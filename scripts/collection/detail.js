// Enhance the regional commerce and pack-comparison documents. Prices, reports,
// availability and cart events still belong to the original controllers.
(() => {
  'use strict';
  const main = document.querySelector('main.pack-page') || document.querySelector('[data-detail-product]')?.closest('main');
  if (!main || main.classList.contains('pd-detail')) return;
  const find = (s, parent = main) => parent.querySelector(s);
  const create = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const heading = find('h1');
  const pack = find('.pack-intro');
  const region = find('[data-detail-product]');
  if (!heading || (!pack && !region)) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)') || { matches:true };
  const french = document.documentElement.lang.startsWith('fr');
  const t = (en, fr) => french ? fr : en;
  const name = heading.textContent.trim();
  const labels = new Map();
  try {
    const data = JSON.parse(document.getElementById('pure-commerce-data')?.textContent || '{}');
    for (const item of data.products || []) labels.set(item.id, item);
  } catch { /* Keep the original controls usable without the optional gallery. */ }

  // Use the exact current size, never a neighboring variant's photograph.
  function attachImage(container, id, select, lazy = false) {
    const product = labels.get(id);
    if (!product || !select) return false;
    const image = create('img', 'pd-image');
    image.decoding = 'async';
    if (lazy) image.loading = 'lazy';
    else image.fetchPriority = 'high';
    image.addEventListener('error', () => { container.hidden = true; });
    const refresh = () => {
      const current = product.variants.find(item => item.size === select.value);
      if (!current?.image || !/^\/assets\/(?:pure-variants|yeezy-products)\/[\w-]+\.webp$/.test(current.image)) {
        container.hidden = true;
        return;
      }
      if (image.getAttribute('src') === current.image) { container.hidden = false; return; }
      image.alt = lazy ? '' : product.name + ' · ' + current.size;
      image.src = current.image;
      container.hidden = false;
      if (image.isConnected && !reduced.matches)
        image.animate?.([{ opacity: .35, transform: 'scale(.96)' }, {opacity: 1, transform: 'scale(1)'}], {duration: 300, easing:'ease-out'});
    };
    container.append(image);
    select.addEventListener('change', refresh);
    addEventListener('pageshow', refresh);
    refresh();
    return true;
  }

  function gallery(stage) {
    const media = create('div', 'pd-media');
    const art = find('.pack-art') || find('.shared-product-image');
    if (art) media.append(art);
    else if (!attachImage(media, region.dataset.detailProduct, find('#detail-size'))) return;
    const controls = create('button', 'pd-zoom');
    controls.type = 'button';
    controls.setAttribute('aria-label',t('Zoom product image','Agrandir le produit'));
    controls.setAttribute('aria-pressed','false');
    controls.addEventListener('click', () => {
      const zoom = stage.classList.toggle('pd-zoomed');
      controls.setAttribute('aria-pressed',String(zoom));
    });
    stage.addEventListener('keydown', e => {
      if (e.key === 'Escape' && stage.classList.contains('pd-zoomed')) controls.click();
    });
    stage.append(media, controls);
    stage.classList.add('pd-gallery');
    // Allow a closer look at any part of the packaging with a mouse.
    stage.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse' || !stage.classList.contains('pd-zoomed')) return;
      const box = stage.getBoundingClientRect();
      media.style.transformOrigin = (e.clientX-box.left)/box.width*100+'% '+(e.clientY-box.top)/box.height*100+'%';
    });
    stage.addEventListener('pointerleave', () => media.style.removeProperty('transform-origin'));
  }

  function configurePacks() {
    const table = find('[data-pack-table]');
    const target = find('[data-pack-target]');
    if (!table || !target) return;
    const entries = [...table.querySelectorAll('tbody th a')];
    if (!entries.length) return;
    // Original anchors remain deep links for a direct trip to the catalog.
    // Selecting a radio highlights the row and updates the main action.
    function choose(link, persist) {
      const row = link.closest('tr');
      for (const current of table.querySelectorAll('tr[aria-current]')) current.removeAttribute('aria-current');
      row.setAttribute('aria-current','true');
      const radio = find('input',row);
      if (radio) radio.checked = true;
      target.href = link.href;
      if (persist) {
        const url = new URL(location.href);
        url.searchParams.set('size',link.textContent.trim());
        history.replaceState(history.state,'',url);
      }
    }
    if (entries.length > 1) for (const link of entries) {
      const radio = create('input');
      radio.type = 'radio';
      radio.name = 'pd-pack';
      radio.value = link.textContent.trim();
      radio.setAttribute('aria-label',t('Select ','Sélectionner ')+radio.value);
      radio.addEventListener('change', () => { if (radio.checked) choose(link, true); });
      link.before(radio);
      link.closest('tr').addEventListener('click', e => {
        if (!e.target.closest('a,input')) { radio.focus({preventScroll:true}); radio.click(); }
      });
    }
    const restore = () => {
      const size = new URL(location.href).searchParams.get('size');
      const selected = entries.find(link => link.textContent.trim() === size);
      if (selected || !size) choose(selected || entries[0], false);
    };
    restore();
    addEventListener('pageshow', restore);
    // Keep the main action clear even when a pack has several strengths.
    if (entries.length > 1) {
      const note = table.nextElementSibling;
      if (note?.classList.contains('pack-note') && !french)
        note.textContent = 'Choose a pack or open its link to view it in the catalog. Unit prices are rounded to the nearest cent.';
    }
  }

  function localNav(options, details) {
    const nav = create('nav','pd-local');
    nav.setAttribute('aria-label',t('Product navigation','Navigation du produit'));
    const inner = create('div');
    const label = create('a','pd-name',name);
    label.title = name;
    label.href = '#pd-top';
    const top = create('span');
    top.id = 'pd-top';
    main.before(top,nav);
    nav.append(inner);
    inner.append(label);
    const add = (text, href, cls) => {
      const link = create('a',cls,text);
      link.href = href;
      inner.append(link);
    };
    if (details) {
      if (!details.id) details.id = 'pd-info';
      add(t('Details','Détails'),'#'+details.id,'pd-jump');
    }
    add(t('Verify','Vérifier'),'/coas','pd-check');
    if (!options.id) options.id = 'pd-options';
    add(pack ? t('Packs','Formats') : t('Buy','Acheter'),'#'+options.id,'pd-buy');
  }

  const stage = create('figure');
  const title = create('div','pd-title');
  if (pack) {
    const options = find('.pack-options');
    if (!options) return;
    pack.before(title);
    const breadcrumb = find('.pack-category');
    const family = breadcrumb.textContent.split('/').pop().trim();
    const route = {'Nasal sprays':'neuromist',Capsules:'biocaps',Pens:'pen',Supplies:'prepkit',Creams:'hydraveil',Vials:'peptides'}[family];
    if (route) {
      const familyLink = create('a', '', family);
      familyLink.href = '/series/'+route;
      breadcrumb.replaceChildren(find('a',breadcrumb),' / ',familyLink);
    }
    title.append(breadcrumb,heading);
    pack.prepend(stage);
    gallery(stage);
    configurePacks();
    localNav(options,find('.pack-guide'));
    for (const guide of main.querySelectorAll('.pack-guide')) {
      const h2 = find('h2',guide);
      if (!h2) continue;
      const fold = create('details');
      const summary = create('summary');
      summary.append(h2);
      fold.append(summary,...guide.childNodes);
      guide.append(fold);
    }
  } else {
    const copy = find('.detail-copy');
    const select = find('.shop-size');
    if (!copy || !select) return;
    copy.prepend(title);
    const type = find('.product-type',copy);
    if (type) title.append(type);
    title.append(heading);
    const desc = find('.detail-blurb');
    if (desc) title.append(desc);
    title.after(stage);
    gallery(stage);
    const bulk = find('[data-detail-bulk]');
    const availability = find('[data-variant-availability]');
    const add = find('.shop-add-row');
    if (availability && add) add.before(availability);
    const price = find('#detail-price'), currency = find('.retail-currency');
    if (price && currency) select.before(price,currency);
    const note = find('.intended-use');
    if (note && add) add.before(note);
    for (const selector of ['.detail-technical','.pure-product-actions']) {
      const item = find(selector,copy);
      if (item) copy.append(item);
    }
    if (bulk) copy.append(bulk);
    const picker = find('.size-picker');
    localNav(picker && !picker.hidden ? picker : select,find('.shop-product-info'));
    for (const card of main.querySelectorAll('.related-grid [data-shop-card]')) {
      const link = find('h2 a',card);
      if (!link || find('img',card)) continue;
      const shot = create('a','pd-related');
      shot.href = link.href;
      shot.setAttribute('aria-label',link.textContent);
      if (attachImage(shot,card.dataset.shopCard,find('[data-pure-card-size]',card),true)) {
        card.prepend(shot);
        new MutationObserver(() => { shot.href = link.href; }).observe(link,{attributes:true,attributeFilter:['href']});
      }
    }
  }
  main.classList.add('pd-detail');
})();
