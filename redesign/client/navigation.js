(() => {
  'use strict';
  const header = document.querySelector('[data-pure-site-header]');
  // Standalone search and query indexing also run on the compact text layout.
  let indexRequest;
  if (header) connectHeader();
  function connectHeader() {
  const nav = document.getElementById('pure-site-nav');
  const menuToggle = header.querySelector('.pure-site-menu-toggle');
  const search = document.getElementById('pure-site-search');
  const searchToggle = header.querySelector('[data-pure-search-toggle]');
  const query = document.getElementById('pure-site-query');
  const results = document.getElementById('pure-site-search-results');
  let searchRevision = 0;
  let menuCloseTimer;
  const desktopMenu = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1100px) and (hover: hover)') : null;
  const desktopLayout = window.matchMedia?.('(min-width: 1100px)');

  const notice = document.querySelector('.pure-site-announcement');
  const dismiss = notice?.querySelector('[data-notice-close]');
  if (dismiss) {
    const hide = () => {
      notice.hidden = true;
      document.body.classList.add('pure-notice-dismissed');
    };
    try { if (window.sessionStorage.getItem('pure-notice-v1') === 'closed') hide(); } catch {}
    if (!notice.hidden) {
      const group = notice.querySelector('.pure-notice-group');
      const repeat = group.cloneNode(true);
      repeat.setAttribute('aria-hidden', 'true');
      for (const link of repeat.querySelectorAll('a')) link.tabIndex = -1;
      group.after(repeat);
      dismiss.hidden = false;
      dismiss.addEventListener('click', () => {
        hide();
        header.querySelector('.pure-site-brand')?.focus({preventScroll: true});
        try { window.sessionStorage.setItem('pure-notice-v1', 'closed'); } catch {}
      });
    }
  }

  function refreshHeader() { header.classList.toggle('is-scrolled', (window.scrollY || 0) > 20); }
  window.addEventListener('pageshow', refreshHeader);
  window.addEventListener('scroll', refreshHeader, {passive: true});

  function closeSubmenus() {
    header.querySelectorAll('.pure-site-sub-toggle[aria-expanded="true"]').forEach(button => {
      button.setAttribute('aria-expanded','false');
      document.getElementById(button.getAttribute('aria-controls')).hidden = true;
    });
  }
  function closeMenu() {
    closeSubmenus();
    const sheet=document.getElementById(menuToggle.getAttribute('aria-controls'));
    if (sheet?.open) sheet.querySelector('[data-mobile-menu-close]').click();
  }
  function resetNavigation(event) {
    const sheet=document.getElementById(menuToggle.getAttribute('aria-controls'));
    const focusInNavigation = document.activeElement === menuToggle || nav.contains(document.activeElement) || sheet?.contains(document.activeElement);
    clearTimeout(menuCloseTimer);
    closeMenu();
    // Keep focus on a visible control if the old layout just hid its menu.
    // The same search form is used in both layouts. Leave its query intact.
    if (focusInNavigation) {
      const target = event.matches ? nav.querySelector('a') : menuToggle;
      target?.focus({preventScroll: true});
    }
  }
  if (desktopLayout?.addEventListener) desktopLayout.addEventListener('change', resetNavigation);
  else desktopLayout?.addListener?.(resetNavigation);
  function setSearch(open, focusBack = false) {
    search.hidden = !open;
    searchToggle.setAttribute('aria-expanded',String(open));
    if (open) { closeMenu(); query.focus(); showResults(); }
    else { searchRevision += 1; if (focusBack) searchToggle.focus(); }
  }
  menuToggle.addEventListener('click',()=>{
    if (!search.hidden) setSearch(false);
    // The modal owns focus immediately. Disclosures in the hidden desktop nav
    // can be tidied on the next frame; a breakpoint change resets them itself.
    if (nav.querySelector('.pure-site-sub-toggle[aria-expanded="true"]')) {
      const finish = () => { if (!desktopLayout?.matches) closeSubmenus(); };
      if (window.requestAnimationFrame) window.requestAnimationFrame(finish);
      else finish();
    }
  });
  header.querySelectorAll('.pure-site-sub-toggle').forEach(button=>button.addEventListener('click',()=>{
    clearTimeout(menuCloseTimer);
    setSearch(false);
    const open = button.getAttribute('aria-expanded') !== 'true'; closeSubmenus();
    button.setAttribute('aria-expanded',String(open)); document.getElementById(button.getAttribute('aria-controls')).hidden = !open;
  }));
  for (const group of header.querySelectorAll('.pure-site-nav-group')) {
    const button = group.querySelector('.pure-site-sub-toggle');
    if (!button) continue;
    // Only hovering the label opens the panel. Entering the adjacent arrow
    // before a click must not run the same toggle twice.
    group.addEventListener('pointerenter', () => {
      if (button.getAttribute('aria-expanded') === 'true') clearTimeout(menuCloseTimer);
    });
    group.querySelector(':scope > a')?.addEventListener('pointerenter', event => {
      if (!desktopMenu?.matches || event.pointerType === 'touch') return;
      clearTimeout(menuCloseTimer); closeSubmenus();
      setSearch(false); button.setAttribute('aria-expanded','true');
      document.getElementById(button.getAttribute('aria-controls')).hidden = false;
    });
    group.addEventListener('pointerleave', () => {
      if (desktopMenu?.matches) menuCloseTimer = setTimeout(() => {
        if (group.contains(document.activeElement)) return;
        button.setAttribute('aria-expanded','false');
        document.getElementById(button.getAttribute('aria-controls')).hidden = true;
      },160);
    });
    group.addEventListener('focusout', () => {
      setTimeout(() => {
        if (group.contains(document.activeElement) || group.matches(':hover')) return;
        button.setAttribute('aria-expanded','false');
        document.getElementById(button.getAttribute('aria-controls')).hidden = true;
      }, 0);
    });
  }
  searchToggle.addEventListener('click',()=>setSearch(search.hidden));
  header.querySelector('[data-pure-search-close]').addEventListener('click',()=>setSearch(false,true));
  document.addEventListener('click',event=>{
    if (!header.contains(event.target)) { setSearch(false); closeMenu(); }
    else if (event.target.closest('a')) { setSearch(false); closeMenu(); }
  });
  document.addEventListener('keydown',event=>{
    if (event.key !== 'Escape') return;
    if (!search.hidden) { event.preventDefault();setSearch(false,true); }
    else { const button=header.querySelector('.pure-site-sub-toggle[aria-expanded="true"]'); if(button){event.preventDefault();closeSubmenus();button.focus();} }
  });
  async function showResults() {
    const revision=++searchRevision; const term=query.value.trim();
    results.textContent='Searching…';
    try {
      const rows=rank(await loadIndex(),term);if(revision!==searchRevision)return;
      results.replaceChildren(...rows.slice(0,7).map(resultItem));
      if(!rows.length)results.textContent='No matches. Try a compound name, “COA” or “calculator”.';
      else if(rows.length>7){const a=document.createElement('a');a.href='/search?q='+encodeURIComponent(term);a.className='pure-site-search-all';a.textContent='View all '+rows.length+' results';results.append(a);}
    } catch { if(revision===searchRevision)results.textContent='Search is temporarily unavailable. Browse products or the research library from the menu.'; }
  }
  query.addEventListener('input',showResults);

  function updateCart() {
    try {
      const rows=window.AltaStore?.cart || JSON.parse(localStorage.getItem('pp-cart')||'[]');
      const count=Array.isArray(rows)?rows.reduce((sum,row)=>sum+(Number.isInteger(row.qty)&&row.qty>0?row.qty:0),0):0;
      const badge=document.getElementById('cart-count');if(badge)badge.textContent=String(count);
      header.querySelector('.pure-site-cart')?.setAttribute('aria-label','Your shopping cart, '+count+(count===1?' item':' items'));
    } catch { /* Browsing remains available when storage is disabled. */ }
  }
  updateCart();window.addEventListener('alta:cart',updateCart);window.addEventListener('storage',updateCart);window.addEventListener('pageshow',updateCart);
  }

  // Treat compound identifiers with and without a hyphen alike. Keep '+' in NAD+
  // and keep word boundaries so a search can match multiple fields.
  const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/([a-z0-9])[-‐‑‒–—−](?=[a-z0-9])/g, '$1').trim();
  function loadIndex() {
    if (!indexRequest) indexRequest=fetch('/assets/pure-design/search-index.json',{credentials:'same-origin'}).then(response=>{
      if(!response.ok)throw Error('Search unavailable');return response.json();
    }).catch(error=>{indexRequest=null;throw error;});
    return indexRequest;
  }
  function rank(rows, term) {
    const words = normalize(term).split(/\s+/).filter(Boolean);
    if (!words.length) return rows.filter(row => ['/','/research-documentation','/research-tools','/coas','/shipping-policy'].includes(row.url));
    const compact = words.join('');
    const matches = [];
    for (const row of rows) {
      const title = normalize(row.title);
      const all = title + ' ' + normalize(row.description) + ' ' + normalize(row.keywords);
      const exact = title.replace(/\s+/g, '') === compact;
      if (!exact && !words.every(word => all.includes(word))) continue;
      const score = exact ? 50 * words.length : words.reduce((sum, word) =>
        sum + (title.startsWith(word) ? 20 : title.includes(word) ? 10 : 1), 0);
      matches.push({row, score});
    }
    return matches.sort((a, b) => b.score - a.score || a.row.title.localeCompare(b.row.title)).map(hit => hit.row);
  }
  function resultItem(row) {
    const a=document.createElement('a');a.href=row.url;
    const title=document.createElement('strong');title.textContent=row.title;
    const type=document.createElement('span');type.textContent=row.type;
    a.append(title,type);return a;
  }
  const fullSearch=document.querySelector('[data-pure-full-search]');
  if(fullSearch) {
    const input=fullSearch.querySelector('input[name="q"]');input.value=new URLSearchParams(location.search).get('q')||'';
    const list=document.querySelector('[data-pure-full-results]');const count=document.querySelector('[data-pure-full-count]');
    let revision=0;
    function fullResult(row) {
      const item = document.createElement('li');
      const id = /^\/product\/([a-z0-9-]+)$/.exec(row.url)?.[1];
      const card = id && document.getElementById('search-product-cards')?.content.querySelector('[data-shop-card="' + id + '"]');
      if (card) {
        item.className = 'full-search-product';
        item.append(card.cloneNode(true));
      } else {
        item.append(resultItem(row));
        const description = document.createElement('p');
        description.textContent = row.description;
        item.append(description);
      }
      return item;
    }
    async function searchPage() {
      const current = ++revision;
      count.textContent = 'Searching…';
      try {
        const rows = rank(await loadIndex(), input.value);
        if (current !== revision) return;
        count.textContent = rows.length + (rows.length === 1 ? ' result' : ' results');
        list.replaceChildren(...rows.map(fullResult));
        list.dispatchEvent(new CustomEvent('pure:products-rendered', {bubbles:true}));
        if (!rows.length) count.textContent = 'No results. Try fewer words or a compound name.';
      } catch {
        if (current === revision) count.textContent = 'Search is temporarily unavailable. Browse the catalogue or resource library below.';
      }
    }
    fullSearch.addEventListener('submit',event=>{event.preventDefault();const next='/search'+(input.value.trim()?'?q='+encodeURIComponent(input.value.trim()):'');history.replaceState(null,'',next);searchPage();});
    // The final export includes the empty-query results. Leave those nodes in
    // place on first paint and load the full index only for a real search.
    if (input.value.trim() || !list.firstElementChild) searchPage();
  }

  if (document.querySelector('.home-section-links')) {
    // Keep the browser's fragment history and modifier-click behavior. A document
    // restored from cache may otherwise leave keyboard focus at the top of the page.
    function focusHomeFragment(event) {
      const target = document.getElementById(location.hash.slice(1));
      if (!target?.classList.contains('home-jump-target') || document.querySelector('dialog[open]')) return;
      const navigationType = window.performance?.getEntriesByType?.('navigation')[0]?.type;
      const restoring = event?.type === 'pageshow' &&
        (event.persisted || navigationType === 'back_forward' || navigationType === 'reload');
      requestAnimationFrame(() => {
        target.focus({preventScroll:true});
        target.scrollIntoView?.({block:'start', behavior: restoring ? 'instant' : 'auto'});
      });
      if (!restoring) return;
      // WebKit can apply the saved scroll offset after pageshow. Realign only
      // an obscured bookmark, and hand control back on the first user input.
      const guard = new AbortController();
      const options = {signal:guard.signal, passive:true};
      const stop = () => guard.abort();
      for (const type of ['wheel','pointerdown','touchstart','keydown','hashchange','pagehide']) {
        window.addEventListener(type,stop,options);
      }
      window.addEventListener('scroll', () => {
        if (document.activeElement !== target) return;
        const top = target.getBoundingClientRect().top;
        if (top < header.getBoundingClientRect().bottom || top >= innerHeight) {
          stop();
          target.scrollIntoView({block:'start', behavior:'instant'});
        }
      },options);
    }
    window.addEventListener('pageshow', focusHomeFragment);
    window.addEventListener('hashchange', focusHomeFragment);
    if (location.hash) focusHomeFragment();
  }

  // The old package used hash navigation. Clean links retain normal browser history,
  // keyboard behaviour, sharing and no-JavaScript navigation in the production build.
  for(const form of document.querySelectorAll('#home-report'))form.addEventListener('submit',event=>{
    event.preventDefault();const value=form.querySelector('input')?.value.trim()||'';location.assign('/coas'+(value?'?q='+encodeURIComponent(value):''));
  });
  const heroData=document.getElementById('pure-hero-variants');
  if(heroData) {
    let variants={};try{variants=JSON.parse(heroData.textContent);}catch{}
    for(const button of document.querySelectorAll('[data-hero-id]'))button.addEventListener('click',()=>{
      const item=variants[button.dataset.heroId];const img=document.querySelector('#hero-plate img');if(!item||!img)return;
      if(item.srcset)img.srcset=item.srcset;
      img.src=item.image;img.alt=item.name+' research vial';
      const reflection=document.querySelector('[data-pure-hero-reflection]');if(reflection){if(item.srcset)reflection.srcset=item.srcset;reflection.src=item.image;}
      const caption=document.querySelector('.vial-caption');if(caption)caption.textContent=item.name+' · Research supply';
      document.querySelectorAll('[data-hero-id]').forEach(candidate=>candidate.setAttribute('aria-pressed',String(candidate===button)));
    });
  }
  const functionalKeys=new Set(['q','query','search','sort','category','product','size','topic','tag','filter']);
  if([...new URLSearchParams(location.search).keys()].some(key=>functionalKeys.has(key)))document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex,follow');
})();
