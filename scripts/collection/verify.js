(() => {
  'use strict';
  const page = document.querySelector('#series .verify-page');
  if (!page) return;
  const find = selector => page.querySelector(selector);
  const rows = [...page.querySelectorAll('[data-pure-report]')];
  const archive = find('.report-filters');
  const controls = Object.fromEntries([...archive.elements].filter(node=>node.name).map(node=>[node.name,node]));
  const aliases = {q:['q','query'],lab:['lab','laboratory'],lot:['reportedLot']};
  const keys = key => aliases[key] || [key];
  const invalid = new Set();
  const clear = find('[data-reset-reports]');
  const more = find('.vf-more');
  const extra = find('.vf-filters');
  const batch = 8;
  const lotForm = find('[data-coa-lot-lookup] form');
  const count = find('#report-count');
  const entries = new Map(rows.map(row=>[row.id,row]));
  const french = () => document.documentElement.lang.startsWith('fr');
  const text = (en,fr) => french()?fr:en;
  const normalize = value => String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replace(/[-‐‑‒–—]/g,'').replace(/(\d)\s+(?=mg\b|mcg\b|ml\b|iu\b)/g,'$1')
    .replace(/[^a-z0-9.+/]+/g,' ').trim();
  const search = new Map(rows.map(row=>[row,normalize(row.dataset.reportSearch)]));
  let matches = [];
  let shown = batch;
  function reveal() {
    rows.forEach(row=>{row.hidden=true});
    for (const row of matches.slice(0,shown)) row.hidden=false;
    more.hidden = shown>=matches.length;
    find('#report-empty').hidden = !!matches.length;
    const scope = [invalid.size?text('Unknown or conflicting filter','Filtre inconnu ou incompatible'):'',
      controls.product.value && controls.product.selectedOptions[0]?.textContent, controls.size.value].filter(Boolean);
    const n = Math.min(matches.length,shown);
    count.textContent = [...scope,text(n+' of '+matches.length+' supplier reports',n+' sur '+matches.length+' rapports de fournisseurs')].join(' · ');
  }
  function filter(updateUrl=false) {
    const terms = normalize(controls.q.value).split(/\s+/).filter(Boolean).map(term=>{
      // A search for 5 mg must not also return 15 mg or 0.5 mg.
      if (/^\d+(?:\.\d+)?(?:mg|mcg|ml|iu)$/.test(term)) {
        const pattern = new RegExp('(?:^|[^0-9.])'+term.replace('.','\\.')+'(?=$|[^a-z0-9])');
        return value=>pattern.test(value);
      }
      return value=>value.includes(term);
    });
    const {size,product,supplier,lot,lab,date} = controls;
    matches = invalid.size ? [] : rows.filter(row=>{
      const d = row.dataset;
      return (!product.value||product.value===d.reportProduct)
        && (!size.value||size.value===d.reportSize)
        && (!supplier.value||supplier.value===d.reportSupplier)
        && (!lab.value||lab.value===d.reportLaboratory)
        && (!date.value||[d.reportDate,d.testDate].includes(date.value))
        && d.reportLot.toLowerCase().includes(lot.value.trim().toLowerCase())
        && terms.every(test=>test(search.get(row)));
    });
    clear.hidden = !invalid.size&&!Object.values(controls).some(control=>control.value);
    extra.classList.toggle('vf-active',[lot,lab,date,supplier].some(control=>control.value));
    shown=batch;
    reveal();
    if (!updateUrl) return;
    const url = new URL(location.href);
    // The ?product=…&lot=… route always means an exact inventory lookup.
    // A partial supplier search must never turn into one after a reload.
    url.searchParams.delete('lot');
    for (const [name,field] of Object.entries(controls)) {
      if (invalid.has(name)) continue;
      const [key,...others] = keys(name);
      for (const alias of others) url.searchParams.delete(alias);
      if (field.value) url.searchParams.set(key,field.value);
      else url.searchParams.delete(key);
    }
    if (url.hash.startsWith('#report-')) url.hash='';
    history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  }
  function openAnchor() {
    let key;
    try { key=decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const row = entries.get(key);
    const index = matches.indexOf(row);
    if (index<0) return;
    if (index>=shown) {
      shown = (1+Math.floor(index/batch))*batch;
      reveal();
    }
    row.querySelector('details').open=true;
    requestAnimationFrame(()=>{
      if (row.hidden || location.hash.slice(1)!==key) return;
      row.scrollIntoView?.({block:'start'});
      row.querySelector('summary').focus({preventScroll:true});
    });
  }
  function restore(initial=false) {
    const params = new URLSearchParams(location.search);
    invalid.clear();
    for (const [key,field] of Object.entries(controls)) {
      const values = keys(key).flatMap(name=>params.getAll(name));
      let value = values[0]||'';
      if (key==='size'&&value) {
        const simple=s=>s.replace(/\s+/g,'').toLowerCase();
        value=[...field.options].find(o=>simple(o.value)===simple(value))?.value||value;
      }
      field.value = value.slice(0,120);
      if (new Set(values).size>1 || field.value!==value) invalid.add(key);
    }
    if ([...extra.querySelectorAll('input,select')].some(el=>el.value)) extra.open=true;
    filter();
    const {product,size,lot} = lotForm.elements;
    if (initial && !invalid.size) {
      if (controls.product.value) {
        product.value=controls.product.value;
        product.dispatchEvent(new Event('change'));
        if ([...size.options].some(o=>o.value===controls.size.value)) size.value=controls.size.value;
      }
      if (params.has('lot')&&params.getAll('lot').length===1&&params.get('lot').length<=lot.maxLength) {
        lot.value=params.get('lot');
        lot.dispatchEvent(new Event('input'));
      }
    }
    if (location.hash.startsWith('#report-')) openAnchor();
    else if (initial && !location.hash && (params.has('lot')||!clear.hidden)) {
      requestAnimationFrame(()=>find(params.has('lot')?'#check-lot':'#supplier-reports').scrollIntoView?.({block:'start'}));
    }
  }
  for (const [name,field] of Object.entries(controls)) {
    field.addEventListener(field.tagName==='SELECT'?'change':'input',()=>{invalid.delete(name);filter(true)});
  }
  clear.addEventListener('click',()=>{
    invalid.clear();
    for (const control of Object.values(controls)) control.value='';
    extra.open=false;
    filter(true);
    controls.q.focus();
  });
  more.addEventListener('click',event=>{
    const next=matches[shown];
    shown+=batch;
    reveal();
    if (!event.detail||more.hidden) next?.querySelector('summary').focus({preventScroll:true});
  });
  archive.addEventListener('submit',event=>{
    event.preventDefault();
    filter(true);
    count.tabIndex=-1;
    count.focus();
  });
  window.addEventListener('popstate',()=>restore());
  window.addEventListener('pageshow',event=>{ if(event.persisted) restore() });
  window.addEventListener('hashchange',openAnchor);
  restore(true);
  find('[data-server-search]').hidden=true;

  // Only create the third-party frame on request. Links remain usable on
  // browsers without a dialog or PDF viewer and when scripts are disabled.
  const viewer = find('.vf-viewer');
  if (typeof viewer.showModal==='function') {
    const sheets=viewer.querySelector('.vf-document');
    const close=viewer.querySelector('header button');
    let previous;
    for (const button of page.querySelectorAll('[data-vf-preview]')) {
      const row=button.closest('article');
      const original=row.querySelector('.vf-original');
      if (!original) continue;
      button.hidden=false;
      button.addEventListener('click',()=>{
        const name=row.querySelector('.vf-name').textContent;
        const title=name+' · '+row.querySelector('.vf-lab').textContent;
        const images=[...row.querySelectorAll('.vf-sheet')];
        viewer.querySelector('h2').textContent=name;
        viewer.querySelector('header p').textContent=row.querySelector('.vf-lab').textContent+' · '+row.dataset.reportDate;
        viewer.querySelector('.vf-source').replaceChildren(original.cloneNode(true));
        sheets.replaceChildren();
        if (images.length) {
          for (const [i,source] of images.entries()) {
            const img=document.createElement('img');
            img.alt=title+' · '+text('Sheet ','Page ')+(i+1);
            img.referrerPolicy='no-referrer';
            img.src=source.href;
            sheets.append(img);
          }
          sheets.tabIndex=0;
        } else {
          const frame=document.createElement('iframe');
          frame.title=title;
          frame.referrerPolicy='no-referrer';
          frame.src=original.href+'#toolbar=0&navpanes=0&view=FitH';
          sheets.removeAttribute('tabindex');
          sheets.append(frame);
        }
        previous=button;
        viewer.showModal();
        sheets.scrollTop=0;
        close.focus();
      });
    }
    close.addEventListener('click',()=>viewer.close());
    viewer.addEventListener('click',event=>{if(event.target===viewer)viewer.close()});
    viewer.addEventListener('close',()=>{
      sheets.replaceChildren();
      previous?.focus({preventScroll:true});
    });
  }
})();
