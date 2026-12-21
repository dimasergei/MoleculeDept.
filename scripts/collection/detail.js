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
  const sizeField = find('#detail-size');
  const selection = create('figcaption','pd-selection');
  selection.setAttribute('aria-live','polite');
  selection.setAttribute('aria-atomic','true');
  const selectedSize = () => pack
    ? find('[data-pack-table] tr[aria-current="true"] th a')?.textContent.trim()
    : sizeField?.value;
  const updateCaption = () => {
    const size = selectedSize();
    const text = size || t('Choose a listed format','Choisissez un format proposé');
    if (selection.textContent === text) return;
    selection.textContent = text;
    if (!reduced.matches) selection.animate?.([{ opacity:.3, transform:'translateY(4px)' }, {opacity:1, transform:'none'}],{duration:230});
  };
  const labels = new Map();
  try {
    const data = JSON.parse(document.getElementById('pure-commerce-data')?.textContent || '{}');
    for (const item of data.products || []) labels.set(item.id, item);
  } catch { /* Keep the original controls usable without the optional gallery. */ }

  // Use the exact current size, never a neighboring variant's photograph.
  function attachImage(container, id, select, lazy = false) {
    const product = labels.get(id);
    if (!product || !select) return false;
    const image = (!lazy && find('.shared-product-image')) || create('img', 'pd-image');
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
    const art = find('.pack-art');
    if (art) media.append(art);
    else if (!attachImage(media, region.dataset.detailProduct, sizeField)) return;
    const scene = create('div','pd-scene');
    const controls = create('button', 'pd-zoom');
    controls.type = 'button';
    controls.setAttribute('aria-label',t('Zoom product image','Agrandir le produit'));
    controls.setAttribute('aria-pressed','false');
    controls.addEventListener('click', () => {
      const zoom = stage.classList.toggle('pd-zoomed');
      controls.setAttribute('aria-pressed',String(zoom));
      media.style.removeProperty('transform-origin');
    });
    stage.addEventListener('keydown', e => {
      if (e.key === 'Escape' && stage.classList.contains('pd-zoomed')) controls.click();
    });
    scene.append(media,controls);
    stage.append(scene,selection);
    stage.classList.add('pd-gallery');
    // A tap repositions the close-up on touch screens without capturing page scroll.
    function inspect(e) {
      if (!stage.classList.contains('pd-zoomed') || e.target.closest('button')) return;
      const box = scene.getBoundingClientRect();
      media.style.transformOrigin = (e.clientX-box.left)/box.width*100+'% '+(e.clientY-box.top)/box.height*100+'%';
    }
    scene.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') inspect(e); });
    scene.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') inspect(e); });
    scene.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') media.style.removeProperty('transform-origin'); });
    if (!pack) {
      sizeField.addEventListener('change',updateCaption);
      addEventListener('pageshow',updateCaption);
      updateCaption();
    }
  }

  // Show the published number of containers, never the capsule count, strength
  // or an estimate. The close-up always uses the original single label.
  function showPack(row) {
    updateCaption();
    const art = find('.pack-art:not(.is-stack)');
    const shot = art && find(':scope > .pack-shot:not(.pack-box)',art);
    if (!shot) return;
    const count = Number(find('[data-pack-count]', row)?.dataset.packCount);
    const old = find('.pd-units',art);
    if (old?.childElementCount === count) return;
    old?.remove();
    if (![3,5,10].includes(count)) return;
    const group = create('div','pd-units');
    group.style.setProperty('--pd-cols',count === 3 ? 3 : 5);
    for (let i=0; i<count; i++) group.append(shot.cloneNode(true));
    art.append(group);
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
      showPack(row);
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
      else updateCaption();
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

  // Only a matching published row may supply report details. Pack pages have
  // no per-pack report mapping. Never infer one from a similar product name.
  function verify(opener) {
    const size = selectedSize();
    const id = sizeField?.selectedOptions[0]?.dataset.reportId;
    const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;
    const product = region?.dataset.detailProduct || new URL(canonical).pathname.match(/^\/product\/([a-z0-9-]+)$/)?.[1];
    const record = !pack && id && size && product && [...main.querySelectorAll('[data-pure-report]')].find(row =>
      row.dataset.pureReport === id && row.dataset.reportProduct === product && row.dataset.reportSize === size);
    const dialog = create('dialog','pd-record');
    dialog.setAttribute('aria-labelledby','pd-record-title');
    const close = create('button','pd-close','×');
    close.type = 'button';
    close.autofocus = true;
    close.setAttribute('aria-label',t('Close verification','Fermer la vérification'));
    const title = create('h2','',name);
    title.id = 'pd-record-title';
    dialog.append(close,create('p','pd-kicker',t('Verify the label','Vérifier l’étiquette')),title,
      create('p','pd-spec',size || t('No format selected','Aucun format sélectionné')));
    if (record) {
      const list = create('dl');
      for (const field of record.querySelectorAll('.report-metadata > div')) {
        if (['Printed lot','Report ID','Laboratory','Date issued','Laboratory verification'].includes(find('dt',field)?.textContent.trim()))
          list.append(field.cloneNode(true));
      }
      if (list.childElementCount) dialog.append(list);
      dialog.append(create('p','',t('This report covers a supplier sample. Compare the lot on your package with the original report.',
        'Ce rapport concerne un échantillon du fournisseur. Comparez le lot sur votre emballage avec le rapport original.')));
    } else {
      dialog.append(create('p','',t('No report is linked to this selection.','Aucun rapport n’est associé à cette sélection.')));
    }
    const query = size && product ? '?'+new URLSearchParams({product,size}) : '';
    const archive = create('a','pd-archive',record ? t('View sample report','Voir le rapport') : t('Search the archive','Rechercher dans les archives'));
    archive.href = record ? '/coas'+query+'#report-'+encodeURIComponent(id) : '/coas/search'+query;
    archive.target = '_blank';
    archive.rel = 'noopener';
    archive.textContent += ' ↗';
    const help = create('a','',t('Contact PURE','Contacter PURE'));
    help.href = '/customer-care';
    const note = create('p','pd-note',t('Missing report, unreadable label or different lot? ',
      'Rapport manquant, étiquette illisible ou lot différent ? '));
    note.append(help);
    dialog.append(archive,note);
    close.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',event=>{
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) dialog.close();
    });
    dialog.addEventListener('close',()=>{dialog.remove();opener.focus({preventScroll:true});},{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  function localNav(options, details) {
    const nav = create('nav','pd-local');
    nav.setAttribute('aria-label',t('Product navigation','Navigation du produit'));
    const inner = create('div');
    const menu = create('details','pd-chapters');
    const label = create('summary','pd-name');
    label.append(create('span','',name),create('span','',t('Explore','Explorer')));
    label.setAttribute('aria-label',t('Explore ','Explorer ')+name);
    const top = create('span');
    top.id = 'pd-top';
    main.before(top,nav);
    nav.append(inner);
    const sheet = create('div','pd-sheet');
    const product = create('strong','',name);
    sheet.append(product);
    menu.append(label,sheet);
    inner.append(menu);
    const add = (text, href, cls, parent=inner) => {
      const link = create('a',cls,text);
      link.href = href;
      parent.append(link);
      return link;
    };
    const chapters = [];
    function chapter(node,text,id) {
      if (!node) return;
      node.id ||= id;
      chapters.push([node,add(text,'#'+node.id,'',sheet)]);
    }
    const buy = pack ? t('Packs','Formats') : t('Buy','Acheter');
    chapter(top,t('Overview','Aperçu'),'pd-top');
    chapter(options,pack ? t('Pack sizes','Formats') : t('Options','Options'),'configure');
    chapter(details,t('Details','Détails'),'pd-info');
    chapter(find('.pack-related,.shop-related'),t('Related products','Produits connexes'),'pd-related');
    menu.addEventListener('toggle',()=>{
      if (!menu.open) return;
      const limit = nav.getBoundingClientRect().bottom + 40;
      const current = chapters.filter(([node])=>node.getBoundingClientRect().top <= limit).at(-1) || chapters[0];
      for (const row of chapters) {
        if (row === current) row[1].setAttribute('aria-current','location');
        else row[1].removeAttribute('aria-current');
      }
    });
    menu.addEventListener('keydown',e=>{
      if (e.key === 'Escape' && menu.open) {
        e.preventDefault();
        menu.open = false;
        label.focus({preventScroll:true});
      }
    });
    sheet.addEventListener('click',e=>{if (e.target.closest('a')) menu.open = false;});
    const dismiss = e=>{if (menu.open && !menu.contains(e.target)) menu.open = false;};
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    if (details) {
      add(t('Details','Détails'),'#'+details.id,'pd-jump');
    }
    if (window.HTMLDialogElement?.prototype.showModal) {
      const check = create('button','pd-check',t('Verify','Vérifier'));
      check.type = 'button';
      check.setAttribute('aria-haspopup','dialog');
      check.addEventListener('click',()=>verify(check));
      inner.append(check);
    } else add(t('Verify','Vérifier'),'/coas','pd-check');
    add(buy,'#'+options.id,'pd-buy');
    // Both pack and regional pages accept the same deep link. Keep any
    // existing anchor ID and leave the browser's back/forward position alone.
    const configure = () => {
      if (location.hash === '#configure') options.scrollIntoView?.({block:'start'});
    };
    if (location.hash === '#configure' && performance.getEntriesByType?.('navigation')[0]?.type !== 'back_forward')
      requestAnimationFrame(configure);
    addEventListener('hashchange',configure);
  }

  const stage = create('figure');
  const title = create('div','pd-title');
  if (pack) {
    const options = find('.pack-options');
    if (!options) return;
    pack.before(title);
    const breadcrumb = find('.pack-category');
    const family = breadcrumb.textContent.split('/').pop().trim();
    const route = {'Nasal sprays':'neuromist',Capsules:'biocaps',Pens:'pen',Supplies:'prepkit',Creams:'hydraveil',Vials:'peptides',Stacks:'corestack',Bottles:'shop'}[family];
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
