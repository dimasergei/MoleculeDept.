/* The native commerce handler remains the owner of price, selection, stock and checkout. */
(() => {
  'use strict';
  const main = document.querySelector('.pure-integrated-design main#view');
  const results = document.querySelector('#pure-query-main [data-public-catalog]');
  if (!results && !main?.querySelector('#catalog-results, #report-results, .merch-page')) return;
  const node = (tag, cls, label) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    return el;
  };
  const anchorLink = (label, url, cls) => {
    const a = node('a',cls,label);
    a.href = url;
    return a;
  };
  // The archive supports a strict product + size search. It does not assert
  // that a supplier sample is the lot shipped with an individual order.
  const archiveLink = (id, size) => '/coas?' + new URLSearchParams({product:id, size});
  // A native picker stays above a wrapping copy of the selection. Keep the
  // full distinguishing quantity readable even after browser text zoom.
  function wrapSelect(select) {
    const wrap = node('span','pl-filter');
    const face = node('span','pl-filter-name');
    face.setAttribute('aria-hidden','true');
    const sync = () => { face.textContent = select.selectedOptions[0]?.text || ''; };
    select.before(wrap);
    wrap.append(face,select);
    select.addEventListener('change',sync);
    sync();
    return sync;
  }
  function readProducts() {
    try {
      const data = JSON.parse(document.getElementById('pure-commerce-data').textContent);
      return new Map(data.products.map(p => [p.id,p]));
    } catch { return new Map(); }
  }
  function artwork(image, lazy) {
    const img = node('img', 'pl-pack');
    img.alt = '';
    img.decoding = 'async';
    img.loading = lazy ? 'lazy' : 'eager';
    img.addEventListener('error', () => { img.hidden = true; }, {once:true});
    if (/^\/assets\/(pure-variants|yeezy-products)\/[\w-]+\.webp$/.test(image)) img.src = image;
    else img.hidden = true;
    return img;
  }
  if (results) {
    // Search results may show a different subset of sizes from the full
    // catalog. Use the exact regional link and its matching variant only.
    const products = readProducts();
    const filters = [...results.querySelectorAll('.pc-filters select')].map(wrapSelect);
    window.addEventListener('pageshow',() => filters.forEach(sync => sync()));
    const cards = results.querySelectorAll('.pc-card[data-product]');
    for (const [i,card] of cards.entries()) {
      const id = card.dataset.product;
      const link = card.querySelector('.pc-card-actions a[href]');
      if (!link || link.origin !== location.origin || link.pathname.replace(/^\/ca\//,'/') !== '/product/'+id) continue;
      const size = new URL(link.href).searchParams.get('size');
      const variant = products.get(id)?.variants.find(item => item.size === size);
      if (!variant) continue;
      const photo = anchorLink('',link.href,'pl-art');
      photo.tabIndex = -1;
      photo.setAttribute('aria-hidden','true');
      photo.append(artwork(variant.image,i>2));
      card.prepend(photo);
    }
    return;
  }
  const reportFilters = main.querySelector('.report-filters');
  if (reportFilters) {
    const product = reportFilters.querySelector('#report-product');
    const help = node('details','pl-guide pl-lot-help');
    const advice = node('p');
    advice.append('Check the product, size and lot printed on the label. If the lot is missing, unreadable or different from the report, ',
      anchorLink('contact PURE','/customer-care'), ' with your order number and a photo of the label.');
    help.append(node('summary','','Can’t find your lot?'), advice);
    if (product) {
      // Keep exact lot lookup separate from the archive's keyword search.
      // Use native form controls. Never copy a search phrase into the lot.
      const form = node('form','pl-lot-form');
      form.action = '/coas';
      form.method = 'get';
      const select = product.cloneNode(true);
      select.removeAttribute('id');
      select.name = 'product';
      select.required = true;
      select.options[0].text = 'Choose a product';
      const lot = node('input');
      lot.name = 'lot';
      lot.required = true;
      lot.maxLength = 180;
      lot.autocomplete = 'off';
      const material = node('label','','Product');
      const code = node('label','','Printed lot number');
      material.append(select);
      code.append(lot);
      form.append(material,code,node('button','','Find exact lot'));
      help.addEventListener('toggle', () => { if (help.open) select.value = product.value; });
      product.addEventListener('change', () => { select.value = product.value; });
      help.append(form);
    }
    reportFilters.before(help);
  }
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
    'laboratory-support':'yeezy-products/bac-3',
    'tissue-reference':'pure-variants/kpv-0',
    'solution-formats':'yeezy-products/bac-10',
    'tb500-identity':'pure-variants/tb-500-0'
  };
  const paths = {
    'assortment-requests':'M7 4h22v23H7z M12 10h12 M12 16h9 M12 22h5 M21 33h12V18',
    'launch-enquiries':'M18 32a14 14 0 1 0 0-28 14 14 0 1 0 0 28 M18 10v9l6 3',
    'digital-gifts':'M4 8h28v21H4z M4 17h28 M14 8v21 M14 17Q4 12 10 11Q13 11 14 17Q21 7 22 13Q22 16 14 17',
    'reference':'M7 3h15l7 7v23H7z M22 3v8h7 M12 17h12 M12 22h9 M12 27h5'
  };
  function symbol(key) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox','0 0 36 36');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class','pl-symbol');
    const path = document.createElementNS(ns,'path');
    path.setAttribute('d',paths[key]);
    svg.append(path);
    return svg;
  }
  for (const tile of main.querySelectorAll('.merch-tile')) {
    const path = tile.querySelector('h3 a')?.pathname || '';
    const slug = path.split('/').pop();
    // Inquiry-only listings have no marketed product to illustrate.
    if (Object.hasOwn(paths,slug) || path.startsWith('/assortment/')) {
      tile.prepend(symbol(Object.hasOwn(paths,slug) ? slug : 'reference'));
      continue;
    }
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
  if (location.pathname === '/collections/digital-gifts') {
    const offer = main.querySelector('.merch-links [href="/gift-cards"]');
    if (offer) {
      offer.classList.add('pl-gift');
      offer.prepend(symbol('digital-gifts'));
    }
  }

  const syncFilters = [...main.querySelectorAll('.shop-toolbar select, .report-filters select, .card-size select')].map(wrapSelect);
  const restoreFilterNames = () => syncFilters.forEach(sync => sync());
  main.querySelector('[data-reset-catalog]')?.addEventListener('click', () => queueMicrotask(restoreFilterNames));
  main.querySelector('[data-reset-reports]')?.addEventListener('click', () => queueMicrotask(restoreFilterNames));
  window.addEventListener('popstate',restoreFilterNames);
  window.addEventListener('pageshow',restoreFilterNames);
  const cards = [...main.querySelectorAll('[data-shop-card]')].filter(card =>
    card.querySelector('.product-body :is(h2,h3) a[href]') && /^[a-z0-9-]+$/.test(card.dataset.shopCard));
  if (!cards.length) return;

  // The regional catalog may order sizes differently from the gallery export.
  // The publisher matches the artwork by exact size and product identifier.
  const products = readProducts();
  if (!products.size) return;
  const labelLink = card => card.querySelector('.product-body :is(h2,h3) a[href]');
  const cardName = card => labelLink(card).textContent.trim();
  const option = card => card.querySelector('[data-pure-card-size]');
  const sizeFor = card => option(card)?.value || card.dataset.pureSize;
  const variantFor = (card,size) => products.get(card.dataset.shopCard)?.variants.find(v => v.size === size);
  const reportFor = card => archiveLink(card.dataset.shopCard,sizeFor(card));
  function artFor(card, lazy = false) {
    return artwork(variantFor(card,sizeFor(card))?.image,lazy);
  }
  function setSize(card,size) {
    const select = option(card);
    if (!select || !variantFor(card,size)) return;
    if (select.value === size && card.dataset.pureSize === size) return;
    select.value = size;
    select.dispatchEvent(new Event('change',{bubbles:true}));
  }

  // A visible product link and a separate route to evidence, both following
  // the native selection even after price sorting, region changes or Back.
  const watch = new MutationObserver(records => {
    for (const { target } of records) {
      const card = target.closest('[data-shop-card]');
      for (const a of card.querySelectorAll('.pl-art, .pl-learn')) a.href = target.href;
    }
  });
  for (const [i, card] of cards.entries()) {
    const link = labelLink(card);
    const hero = anchorLink('',link.href,'pl-art');
    hero.tabIndex = -1;
    hero.setAttribute('aria-hidden', 'true');
    card.prepend(hero);
    const actions = node('div','pl-card-links');
    const learn = anchorLink('Learn more',link.href,'pl-learn');
    const verify = anchorLink('Find reports',reportFor(card),'pl-verify');
    actions.append(learn,verify);
    card.querySelector('.product-body').append(actions);
    watch.observe(link, {attributes:true, attributeFilter:['href']});
    let shown;
    const sync = () => {
      const size = sizeFor(card);
      if (shown === size) return;
      const label = cardName(card) + ' ' + size;
      hero.replaceChildren(artFor(card,shown === undefined && i > 2));
      verify.href = reportFor(card);
      learn.setAttribute('aria-label','Learn more about ' + label);
      verify.setAttribute('aria-label','Find reports for ' + label);
      shown = size;
    };
    option(card)?.addEventListener('change',sync);
    syncFilters.push(sync);
    sync();
  }

  // /shop saves its own filters and variant selections. Editorial collections
  // use the same card controls but have no filter bar or native restore step.
  if (!main.querySelector('#catalog-results')) {
    const saved = history.state?.pureLineup;
    const sizes = saved?.path === location.pathname ? {...saved.sizes} : {};
    const restore = () => {
      for (const card of cards) setSize(card,sizes[card.dataset.shopCard]);
    };
    restore();
    window.addEventListener('pageshow',restore);
    main.addEventListener('change',event => {
      if (!event.target.matches('[data-pure-card-size]')) return;
      const card = event.target.closest('[data-shop-card]');
      if (!cards.includes(card) || !variantFor(card,event.target.value)) return;
      sizes[card.dataset.shopCard] = event.target.value;
      try {
        history.replaceState({...history.state,pureLineup:{path:location.pathname,sizes}},'');
      } catch { /* Browsing and native changes work with history storage disabled. */ }
    });
  }

  // Reveal once on entry, without rendering off-screen cards invisible when
  // scripting, motion or intersection observers are unavailable.
  const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
  if (motion?.matches && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        target.classList.add('pl-enter');
      }
    },{threshold:.06});
    cards.forEach(card => observer.observe(card));
  }

  const anchor = main.querySelector('.shop-count-row, .merch-section:has(.shop-grid) > header');
  if (cards.length < 2 || !anchor || !window.HTMLDialogElement?.prototype.showModal) return;
  const compare = node('button', 'pl-compare', 'Compare products');
  compare.type = 'button';
  compare.setAttribute('aria-haspopup', 'dialog');
  anchor.append(compare);
  const idOf = card => card.dataset.shopCard;
  const catalog = new Map(cards.map(card => [idOf(card),card]));
  const requested = new URL(location.href).searchParams;
  const ids = requested.get('compare')?.split(',') || [];
  const sizes = requested.get('sizes')?.split(';') || [];
  const valid = [2,3].includes(ids.length) && new Set(ids).size === ids.length &&
    ids.every(id => catalog.has(id)) && (!sizes.length || (sizes.length === ids.length &&
      ids.every((id,index) => variantFor(catalog.get(id),sizes[index]))));
  let pair = valid ? ids.map(id => catalog.get(id)) : [];

  function reflect(open) {
    const url = new URL(location.href);
    if (open) {
      url.searchParams.set('compare',pair.map(idOf).join(','));
      url.searchParams.set('sizes',pair.map(sizeFor).join(';'));
    } else {
      url.searchParams.delete('compare');
      url.searchParams.delete('sizes');
    }
    history.replaceState(history.state,'',url);
  }
  function openComparison() {
    const dialog = node('dialog', 'pl-dialog');
    dialog.setAttribute('aria-labelledby', 'pl-title');
    const title = node('h2', '', 'Compare products');
    title.id = 'pl-title';
    const close = node('button', 'pl-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close comparison');
    close.autofocus = true;
    const grid = node('div', 'pl-pair');
    const width = node('button','pl-width');
    width.type = 'button';
    width.hidden = catalog.size < 3;
    const visible = [...main.querySelectorAll('[data-shop-card]:not([hidden])')].filter(card => cards.includes(card));
    const choices = [...new Set([...visible, ...cards])];
    if (!pair.length) pair = choices.slice(0, 2);
    const columns = [0,1,2].map(i => {
      const col = node('section', 'pl-item');
      const field = node('label', 'pl-picker');
      const select = node('select');
      select.setAttribute('aria-label','Product ' + (i+1));
      const name = node('span');
      name.setAttribute('aria-hidden', 'true');
      for (const c of choices) {
        const suffix = idOf(c).startsWith('bac-') ? ' ' + sizeFor(c) : '';
        select.add(new Option(cardName(c) + suffix,idOf(c)));
      }
      select.addEventListener('change', () => {
        pair[i] = catalog.get(select.value);
        refresh();
      });
      const photo = node('div','pl-photo');
      const size = node('select','pl-size');
      size.addEventListener('change', () => {
        setSize(pair[i],size.value);
        refresh();
      });
      const price = node('strong','pl-price');
      price.setAttribute('aria-live','polite');
      const stock = node('span','pl-stock');
      const link = node('a','pl-detail','View product');
      const group = node('span','pl-group');
      const report = node('a','pl-verify','Find reports');
      field.append(name,select);
      col.append(field,photo,size,price,stock,link,group,report);
      const sync = wrapSelect(size);
      grid.append(col);
      return {col,name,select,photo,size,price,stock,link,group,report,sync};
    });
    function syncCommerce() {
      pair.forEach((card,i) => {
        const {price,stock,link} = columns[i];
        const text = card.querySelector('.card-money')?.textContent.trim() || '';
        if (price.textContent !== text) price.textContent = text;
        stock.textContent = card.querySelector('.card-stock')?.textContent.trim() || '';
        link.href = labelLink(card).href;
      });
    }
    function refresh() {
      width.textContent = pair.length === 3 ? 'Remove third product' : 'Add a third product';
      grid.classList.toggle('pl-three',pair.length === 3);
      columns.forEach(({col,name,select,photo,size,link,group,report},i) => {
        const card = pair[i];
        col.hidden = !card;
        if (!card) return;
        for (const item of select.options) item.disabled = item.value !== idOf(card) && pair.includes(catalog.get(item.value));
        select.value = idOf(card);
        name.textContent = select.selectedOptions[0].text;
        const label = cardName(card) + ' ' + sizeFor(card);
        if (size.dataset.product !== idOf(card)) {
          const choices = option(card)?.options;
          const options = choices ? [...choices].map(o => new Option(o.text,o.value)) : [new Option(sizeFor(card))];
          size.replaceChildren(...options);
          size.dataset.product = idOf(card);
          size.disabled = options.length === 1;
          size.setAttribute('aria-label','Size for ' + cardName(card));
        }
        size.value = sizeFor(card);
        columns[i].sync();
        if (photo.dataset.label !== label) {
          photo.replaceChildren(artFor(card));
          photo.dataset.label = label;
        }
        link.setAttribute('aria-label', 'View ' + label);
        group.textContent = card.dataset.pureGroup;
        report.href = reportFor(card);
        report.setAttribute('aria-label','Find reports for ' + label);
      });
      syncCommerce();
      reflect(true);
    }
    width.addEventListener('click',() => {
      if (pair.length === 3) pair.pop();
      else pair.push(choices.find(card => !pair.includes(card)));
      refresh();
      if (pair.length === 3) columns[2].select.focus();
    });
    const pricing = new MutationObserver(syncCommerce);
    for (const card of cards) {
      const money = card.querySelector('.card-money');
      if (money) pricing.observe(money, {subtree:true, childList:true, characterData:true});
      pricing.observe(labelLink(card), {attributes:true,attributeFilter:['href']});
    }
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => {
      const box = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) dialog.close();
    });
    dialog.addEventListener('close', () => {
      pricing.disconnect();
      reflect(false);
      dialog.remove();
      compare.focus({preventScroll:true});
    }, { once:true });
    dialog.append(close,title,width,grid,node('p','pl-note','Supplier reports describe the sample tested. Check the printed lot before relying on a record.'));
    main.append(dialog);
    refresh();
    dialog.showModal();
  }
  compare.addEventListener('click',openComparison);
  if (valid) {
    sizes.forEach((size,i) => setSize(pair[i],size));
    openComparison();
  }
})();
