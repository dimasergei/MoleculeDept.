/* The native commerce handler remains the owner of price, selection, stock and checkout. */
(() => {
  'use strict';
  const main = document.querySelector('.pure-integrated-design main#view');
  if (!main || !main.querySelector('#catalog-results, #report-results, .merch-page')) return;
  const node = (tag, cls, label) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    return el;
  };
  function disclosure(section, label) {
    if (!section) return;
    const panel = node('details', 'pl-guide');
    panel.append(node('summary', '', label));
    section.before(panel);
    panel.append(section);
    const openAtAnchor = () => {
      const target = location.hash && document.getElementById(location.hash.slice(1));
      if (target && panel.contains(target)) panel.open = true;
    };
    openAtAnchor();
    window.addEventListener('hashchange', openAtAnchor);
  }

  // Retain the entire original description and its links, including headings and anchor IDs.
  const quick = main.querySelector('#catalog-quick-answer');
  if (quick) {
    const details = main.querySelector('.shop-intro details');
    if (details) {
      details.append(quick);
      if (location.hash === '#catalog-quick-answer') details.open = true;
    }
  }
  const intro = main.querySelector('.shop-intro');
  const tabs = main.querySelector('.collection-links');
  const reports = main.querySelector('.collection-report-link');
  if (tabs && reports) tabs.append(reports);
  const marketLinks = main.querySelector('.pure-market-guides');
  if (marketLinks && intro?.querySelector('details')) intro.querySelector('details').append(marketLinks);
  disclosure(main.querySelector('#testing-methods-and-lots'), 'Testing methods and lot verification');

  const covers = {
    'multi-item-research-sets':'pure-variants/bpc-tb-500-0',
    'featured-compounds':'pure-variants/bpc-157-0',
    'cellular-ageing-research':'pure-variants/nad-0',
    'metabolic-research':'pure-variants/retatrutide-0',
    'metabolic-reference':'pure-variants/tirzepatide-0',
    'supplies':'yeezy-products/bac-3',
    'tissue-research':'pure-variants/kpv-0',
    'solution-formats':'yeezy-products/bac-10',
    'tb500-identity':'pure-variants/tb-500-0'
  };
  for (const tile of main.querySelectorAll('.merch-tile')) {
    const slug = tile.querySelector('h3 a')?.pathname.split('/').pop();
    if (!Object.hasOwn(covers,slug)) continue;
    const art = node('div','pl-art');
    const img = node('img','pl-pack');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => art.remove(), {once:true});
    img.src = '/assets/' + covers[slug] + '.webp';
    art.append(img);
    tile.prepend(art);
  }

  // Keep both native selectors and their semantics. Long choices can wrap before the chevron.
  const syncFilters = [];
  for (const select of main.querySelectorAll('.shop-toolbar select')) {
    const face = node('span', 'pl-filter-name');
    face.setAttribute('aria-hidden','true');
    const sync = () => { face.textContent = select.selectedOptions[0]?.text || ''; };
    select.before(face);
    select.addEventListener('change',sync);
    syncFilters.push(sync);
    sync();
  }
  const restoreFilterNames = () => syncFilters.forEach(sync => sync());
  main.querySelector('[data-reset-catalog]')?.addEventListener('click', () => queueMicrotask(restoreFilterNames));
  window.addEventListener('pageshow',restoreFilterNames);
  const cards = [...main.querySelectorAll('[data-shop-card]')].filter(card =>
    card.querySelector('.product-body :is(h2,h3) a[href]') && /^[a-z0-9-]+$/.test(card.dataset.shopCard));
  if (!cards.length) return;

  let fallbackProducts;
  function fallback(card, index) {
    if (!fallbackProducts) {
      try {
        const products = JSON.parse(document.getElementById('pure-commerce-data').textContent).products;
        fallbackProducts = new Map(products.map(p => [p.id, p.variants]));
      } catch { fallbackProducts = new Map(); }
    }
    return fallbackProducts.get(card.dataset.shopCard)?.[index]?.image;
  }
  const labelLink = card => card.querySelector('.product-body :is(h2,h3) a[href]');
  const cardName = card => labelLink(card).textContent.trim();
  const option = card => card.querySelector('[data-pure-card-size]');
  function artFor(card, lazy = false) {
    const id = card.dataset.shopCard;
    const select = option(card);
    const index = Math.max(0, select?.selectedIndex || 0);
    const img = node('img', 'pl-pack');
    img.alt = '';
    img.decoding = 'async';
    img.loading = lazy ? 'lazy' : 'eager';
    img.addEventListener('error', () => {
      const src = fallback(card, index);
      if (src?.startsWith('/assets/') && src !== img.getAttribute('src')) img.src = src;
      else img.hidden = true;
    });
    img.src = select?.options.length > 1
      ? '/assets/pure-variants/' + id + '-' + index + '.webp'
      : '/assets/yeezy-products/' + id + '.webp';
    return img;
  }

  for (const [i, card] of cards.entries()) {
    const link = labelLink(card);
    const hero = node('a', 'pl-art');
    hero.tabIndex = -1; // The adjacent heading is the accessible keyboard link.
    hero.setAttribute('aria-hidden', 'true');
    hero.setAttribute('href', link.getAttribute('href'));
    hero.append(artFor(card, i > 2));
    card.prepend(hero);
    const select = option(card);
    if (select) {
      let shown = select.selectedIndex;
      const sync = () => {
        if (shown === select.selectedIndex) return;
        shown = select.selectedIndex;
        hero.replaceChildren(artFor(card));
      };
      select.addEventListener('change',sync);
      syncFilters.push(sync);
    }
  }

  // Follow the locale and size reflected by the original product links.
  const watch = new MutationObserver(records => {
    for (const { target } of records) {
      target.closest('[data-shop-card]')?.querySelector('.pl-art')?.setAttribute('href', target.getAttribute('href'));
    }
  });
  cards.forEach(card => watch.observe(labelLink(card), { attributes:true, attributeFilter:['href'] }));

  const anchor = main.querySelector('.shop-count-row, .merch-section:has(.shop-grid) > header');
  if (cards.length < 2 || !anchor || !window.HTMLDialogElement?.prototype.showModal) return;
  const compare = node('button', 'pl-compare', 'Compare products');
  compare.type = 'button';
  compare.setAttribute('aria-haspopup', 'dialog');
  anchor.append(compare);
  let pair = [];
  compare.addEventListener('click', () => {
    const dialog = node('dialog', 'pl-dialog');
    dialog.setAttribute('aria-labelledby', 'pl-title');
    const title = node('h2', '', 'Compare products');
    title.id = 'pl-title';
    const close = node('button', 'pl-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close comparison');
    close.autofocus = true;
    const grid = node('div', 'pl-pair');
    const visible = [...main.querySelectorAll('[data-shop-card]:not([hidden])')].filter(card => cards.includes(card));
    const choices = [...new Set([...visible, ...cards])];
    if (!pair.length) pair = choices.slice(0, 2);
    const columns = pair.map((card, i) => {
      const col = node('section', 'pl-item');
      const field = node('label', 'pl-picker');
      const select = node('select');
      select.setAttribute('aria-label', 'Product ' + (i+1));
      const name = node('span');
      name.setAttribute('aria-hidden', 'true');
      for (const c of choices) {
        const name = cardName(c);
        const suffix = c.dataset.shopCard.startsWith('bac-') ? ' ' + c.dataset.pureSize : '';
        select.add(new Option(name + suffix, c.dataset.shopCard));
      }
      select.value = card.dataset.shopCard;
      select.addEventListener('change', () => {
        pair[i] = choices[select.selectedIndex];
        refresh();
      });
      const body = node('div', 'pl-facts');
      body.setAttribute('aria-live', 'polite');
      field.append(name, select);
      col.append(field, body);
      grid.append(col);
      return {name,select,body};
    });
    function refresh() {
      columns.forEach(({name,select,body}, i) => {
        const card = pair[i];
        for (const o of select.options) o.disabled = o.value === pair[1-i].dataset.shopCard;
        name.textContent = select.selectedOptions[0].text;
        const link = node('a', 'pl-detail', 'View product');
        link.href = labelLink(card).href;
        link.setAttribute('aria-label', 'View ' + cardName(card) + ' ' + card.dataset.pureSize);
        const size = node('strong', 'pl-size', card.dataset.pureSize);
        const price = node('span', 'pl-price', card.querySelector('.card-money')?.textContent.trim());
        const sizes = option(card) ? [...option(card).options].map(o => o.text).join(' · ') : card.dataset.pureSize;
        body.replaceChildren(artFor(card), size, price, link,
          node('strong', '', 'Available sizes'), node('p', '', sizes),
          node('strong', '', 'Collection'), node('p', '', card.dataset.pureGroup));
      });
    }
    const pricing = new MutationObserver(refresh);
    for (const card of cards) {
      const money = card.querySelector('.card-money');
      if (money) pricing.observe(money, {subtree:true, childList:true, characterData:true});
    }
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => {
      const box = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) dialog.close();
    });
    dialog.addEventListener('close', () => {
      pricing.disconnect();
      dialog.remove();
      compare.focus({preventScroll:true});
    }, { once:true });
    dialog.append(close, title, grid);
    main.append(dialog);
    refresh();
    dialog.showModal();
  });
})();
