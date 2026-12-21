// Enhance the exported public shell without rebuilding React-owned links or the bag.
(() => {
  'use strict';
  const header = document.querySelector('header.pure-viewer-header') || document.querySelector('header.pure-public-header');
  if (!header) return;
  const mobile = header.querySelector('details.pure-public-menu');
  const trigger = mobile?.querySelector('summary');
  const narrow = matchMedia('(max-width:833px)');
  const focus = el => el?.focus({preventScroll:true});
  const activeSubmenu = () => mobile?.querySelector('.pure-submenu[open]');
  const label = trigger?.getAttribute('aria-label') || 'Open navigation';
  const mobileList = mobile?.querySelector('nav');
  let listPosition = 0;

  function closeLevel(sub, restore) {
    if (!sub) return;
    const summary = sub.querySelector('summary');
    sub.open = false;
    if (summary.dataset.originalLabel) summary.setAttribute('aria-label',summary.dataset.originalLabel);
    if (restore) {
      mobileList.scrollTop = listPosition;
      summary.focus();
    }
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
      mobileList.scrollTop = 0;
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
    listPosition = mobileList.scrollTop;
    panel.open = true;
    summary.dataset.originalLabel = summary.getAttribute('aria-label') || 'Show links';
    summary.setAttribute('aria-label','Back to main menu');
    mobileList.scrollTop = 0;
    focus(panel.querySelector('a'));
  });
  narrow.addEventListener('change', () => {
    if (mobile?.open) closeMenu(false);
  });

  // The viewer also handles Escape. Close only the active menu, even if
  // the pointer opened it while keyboard focus was still on the product.
  const desktopItems = [...header.querySelectorAll('.pure-links .pure-public-nav-item')];
  header.addEventListener('pointermove',()=>header.removeAttribute('data-pc-keys'),{passive:true});
  header.addEventListener('focusin',event=>{
    if (event.target.closest('.pure-links') && event.target.matches(':focus-visible')) header.setAttribute('data-pc-keys','');
  });
  header.addEventListener('focusout',event=>{
    if (!event.relatedTarget?.closest?.('.pure-links')) header.removeAttribute('data-pc-keys');
  });
  function dismiss(item) {
    item.setAttribute('data-menu-dismissed','');
    item.setAttribute('data-pc-collapsed','');
    focus(item.querySelector('[data-primary-link]'));
  }
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || narrow.matches ||
        event.target.closest?.('dialog[open],[role="dialog"]:not(.pure-viewer),.pure-links .pure-public-nav-item')) return;
    const item = desktopItems.find(el => el.matches(':hover') && el.querySelector('.pure-submenu-panel')?.getClientRects().length);
    if (!item) return;
    dismiss(item);
    event.preventDefault();
    event.stopPropagation();
  },true);
  header.addEventListener('keydown', event => {
    const item = event.target.closest('.pure-links .pure-public-nav-item');
    if (item && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      header.setAttribute('data-pc-keys','');
      const primary = item.querySelector('[data-primary-link]');
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const links = [primary,...item.querySelectorAll('.pure-submenu-panel a')];
        const i = links.indexOf(event.target);
        if (i < 0 || links.length < 2) return;
        event.preventDefault();
        item.removeAttribute('data-menu-dismissed');
        item.removeAttribute('data-pc-collapsed');
        links[(i+(event.key === 'ArrowUp' ? -1 : 1)+links.length)%links.length].focus();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const n = desktopItems.length;
        const i = (desktopItems.indexOf(item)+(event.key === 'ArrowLeft' ? -1 : 1)+n)%n;
        focus(desktopItems[i].querySelector('[data-primary-link]'));
      }
    }
    if (event.key === 'Escape') {
      if (mobile?.open) {
        const sub = activeSubmenu();
        if (sub) closeLevel(sub,true);
        else closeMenu(true);
      } else if (item?.querySelector('.pure-submenu-panel') && !item.hasAttribute('data-pc-collapsed')) {
        dismiss(item);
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
  for (const item of desktopItems) {
    item.addEventListener('pointerenter',()=>item.removeAttribute('data-pc-collapsed'));
    item.addEventListener('pointerleave',()=>{if (!item.matches(':focus-within')) item.removeAttribute('data-menu-dismissed');});
    item.addEventListener('focusout',event=>{
      if (!item.contains(event.relatedTarget)) {
        item.removeAttribute('data-menu-dismissed');
        item.removeAttribute('data-pc-collapsed');
      }
    });
  }

  // Fetch the storefront's own final catalog once and only after search is used.
  const search = header.querySelector('.pure-actions a[href="/search"]');
  if (!search || !window.HTMLDialogElement?.prototype.showModal) return;
  let request;
  const normalize = text => text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f\-‐‑–—]/g,'').trim();
  // Collections and Journal may be published after the search index. Reuse
  // the header's actual names and routes, including new categories.
  // Keep the original slug searchable while showing only the current label.
  const families = [...header.querySelectorAll('.pure-links [data-primary-link][href^="/series/"]')]
    .map(link=>({title:link.textContent.trim(),url:link.pathname,type:'Collection',keywords:link.pathname.slice('/series/'.length)}));
  const journal = header.querySelector('.pure-links [data-primary-link][href="/journal"]');
  const destinations = [...families];
  if (journal) destinations.push({title:journal.textContent.trim(),url:journal.pathname,type:'Journal',keywords:'articles reading'});
  const primaryUrls = new Set(destinations.map(item=>item.url));
  const french = document.documentElement.lang.startsWith('fr');
  const fetchIndex = () => request ||= fetch('/assets/pure-design/search-index.json').then(res=>{
    if (!res.ok) throw Error('Unavailable');
    return res.json();
  }).then(rows => [...destinations,...rows.filter(row=>!primaryUrls.has(row.url)&&!row.url.startsWith('/series/'))].map(row=>({
    title:row.title,url:row.url,name:normalize(row.title),
    group:/^\/(?:ca\/)?product\//.test(row.url) ? 'product' :
      /^\/(?:fr\/)?(?:journal|guides)(?:[/?#]|$)/.test(row.url) ? 'journal' :
      /^\/(?:research-documentation|research-library|research-glossary|coas|testing)(?:[/?#]|$)/.test(row.url) ? 'docs' :
      /^\/(?:series|shop|collections?)(?:[/?#]|$)/.test(row.url) ? 'family' : 'other',
    terms:normalize([row.title,row.type,row.keywords,row.description].join(' '))
  }))).catch(error=>{request=null;throw error;});

  search.addEventListener('click',event=>{
    if (event.button || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (document.querySelector('dialog.pc-search[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'pc-search';
    dialog.setAttribute('aria-label','Search Pure');
    dialog.innerHTML = `<form role="search" method="get" action="/search">
      <div><button type="submit" aria-label="Submit search"></button>
      <input type="search" autocomplete="off" maxlength="120" name="q" autofocus aria-label="Search Pure" placeholder="Search Pure">
      <button type="button" class="pc-clear" hidden aria-label="Clear search"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="m8 8 8 8M16 8l-8 8" stroke="var(--pc-surface)" stroke-width="1.8" stroke-linecap="round"/></svg></button>
      <button type="button" aria-label="Close search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"><path d="m5 5 14 14M19 5 5 19"/></svg></button></div>
      <p role="status">Quick links</p><nav aria-label="Suggestions"></nav></form>`;
    const input = dialog.querySelector('input');
    const nav = dialog.querySelector('nav');
    const heading = dialog.querySelector('p');
    const clear = dialog.querySelector('.pc-clear');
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
    function section(label) {
      const title = document.createElement('h2');
      title.textContent = label;
      nav.append(title);
    }
    let revision = 0;
    async function suggest() {
      const version = ++revision;
      const value = input.value.trim();
      clear.hidden = !input.value;
      dialog.scrollTop = 0;
      nav.replaceChildren();
      if (!value) {
        heading.textContent = 'Quick links';
        add('Shop all products',families[0]?.url || '/shop');
        add('Find a lab report','/coas');
        if (journal) add(journal.textContent.trim(),journal.pathname);
        else add('Research guides','/research-documentation');
        add('Shipping','/shipping-policy');
        add('Customer Care','/customer-care');
        return;
      }
      heading.textContent = 'Searching…';
      const query = encodeURIComponent(value);
      try {
        const all = await fetchIndex();
        if (version !== revision || !dialog.open) return;
        const phrase = normalize(value);
        const words = phrase.split(/\s+/);
        const score = row=>(row.name === phrase ? 0 : row.name.startsWith(phrase) ? 1 : row.name.includes(phrase) ? 2 : 3) +
          (row.group==='journal' && row.url.startsWith('/fr/')!==french ? .5 : 0);
        const rows = phrase ? all.filter(row=>words.every(word=>row.terms.includes(word))).sort((a,b)=>score(a)-score(b)) : [];
        const show = (group,label,limit) => {
          const matches = rows.filter(row=>row.group===group).slice(0,limit);
          if (matches.length) section(label);
          for (const row of matches) add(row.title,row.url);
          return matches.length;
        };
        const count = show('family','Collections',2) + show('product','Products',4) +
          show('journal','Pure Journal',3) + show('docs','Documentation',2) + show('other','More from Pure',2);
        heading.textContent = count ? count + (count === 1 ? ' suggested link' : ' suggested links') :
          'No matching pages. Try a different name or check the report archive.';
      } catch {
        if (version !== revision || !dialog.open) return;
        heading.textContent = 'Suggestions unavailable.';
      }
      // A query is not evidence of an inventory or lot match.
      section('Search for “'+value+'”');
      add('Search supplier reports','/coas?q='+query);
      add('View full search','/search?q='+query);
    }

    dialog.addEventListener('keydown',event=>{
      if (event.isComposing) {event.stopPropagation();return;}
      if (event.key === 'Escape') {event.preventDefault();dialog.close();}
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const links = [input,...nav.querySelectorAll('a')];
        const i = links.indexOf(event.target);
        if (i !== -1 && links.length > 1) {
          event.preventDefault();
          links[(i+(event.key === 'ArrowUp' ? -1 : 1)+links.length)%links.length].focus();
        }
      }
      event.stopPropagation();
    });
    dialog.addEventListener('close',()=>{
      dialog.remove();
      search.setAttribute('aria-expanded','false');
      focus(search);
    },{once:true});
    dialog.addEventListener('click',e=>{if(e.target === dialog) dialog.close();});
    dialog.querySelector('[aria-label="Close search"]').onclick = () => dialog.close();
    clear.onclick = () => {input.value = '';focus(input);suggest();};
    input.oninput = suggest;
    document.body.append(dialog);
    search.setAttribute('aria-haspopup','dialog');
    search.setAttribute('aria-expanded','true');
    dialog.showModal();
    focus(input);
    suggest();
  });
})();
