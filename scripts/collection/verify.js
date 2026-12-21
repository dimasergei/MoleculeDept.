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

  // The browser PDF plug-in can lay itself out before the dialog has its
  // final width. Draw each page at print resolution and size it to the sheet.
  // Fetch the renderer and the document only after a visitor requests them.
  const viewer = find('.vf-viewer');
  if (typeof viewer.showModal!=='function') return;
  const sheets=viewer.querySelector('.vf-document');
  const close=viewer.querySelector('header button');
  const sources=viewer.querySelector('.vf-source');
  const vendor=new URL(viewer.dataset.reader,location.origin).href;
  let previous,dispose;
  function magnification(){
    const button=document.createElement('button');
    button.type='button';
    button.setAttribute('aria-pressed','false');
    button.textContent=text('Zoom in','Agrandir');
    button.onclick=()=>{
      const zoom=sheets.classList.toggle('vf-zoom');
      button.setAttribute('aria-pressed',String(zoom));
      button.textContent=zoom?text('Fit width','Ajuster'):text('Zoom in','Agrandir');
      if(!zoom)sheets.scrollLeft=0;
    };
    sources.append(button);
  }
  async function previewPdf(row,title,original){
    const controller=new AbortController(),{signal}=controller;
    let task,active;
    dispose=()=>{
      controller.abort();
      active?.cancel();
      if(task)task.destroy().catch(()=>{});
    };
    const message=document.createElement('p');
    message.className='vf-progress';
    message.setAttribute('role','status');
    message.textContent=text('Opening report…','Ouverture du rapport…');
    sheets.append(message);
    try{
      const [pdf,bytes]=await Promise.all([
        import(vendor+'pdf.min.mjs'),
        fetch('/api/customer-config?report_file='+encodeURIComponent(row.dataset.pureReport),{
          signal,credentials:'same-origin',referrerPolicy:'no-referrer'
        }).then(response=>{
          if(!response.ok)throw Error('Report HTTP '+response.status);
          return response.arrayBuffer();
        })
      ]);
      if(signal.aborted)return;
      pdf.GlobalWorkerOptions.workerSrc=vendor+'pdf.worker.min.mjs';
      task=pdf.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,enableXfa:false,
        standardFontDataUrl:vendor+'standard_fonts/',wasmUrl:vendor+'wasm/',cMapUrl:vendor+'cmaps/',cMapPacked:true});
      const doc=await task.promise;
      if(!Number.isInteger(doc.numPages)||doc.numPages<1||doc.numPages>12)throw Error('Open the original');
      const width=Math.min(2100,Math.max(1180,Math.round(sheets.clientWidth*2.2)));
      for(let i=1;i<=doc.numPages;i++){
        if(signal.aborted)return;
        const sheet=await doc.getPage(i);
        if(signal.aborted)return;
        const size=sheet.getViewport({scale:1});
        const viewport=sheet.getViewport({scale:Math.min(width/size.width,3000/size.height)});
        const canvas=document.createElement('canvas');
        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',title+' · Page '+i+' / '+doc.numPages);
        active=sheet.render({canvas,canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#ffffff'});
        await active.promise;
        active=null;
        if(signal.aborted)return;
        sheet.cleanup();
        if(i===1){
          message.remove();
          magnification();
        }
        sheets.append(canvas);
      }
    }catch(error){
      if(signal.aborted)return;
      console.warn('Report preview is using the browser viewer.',error?.message);
      // Preserve native viewing when the publisher does not supply bytes
      // to the server. The original also stays in the dialog header.
      const frame=document.createElement('iframe');
      frame.title=title;frame.referrerPolicy='no-referrer';
      frame.src=original.href+'#toolbar=0&navpanes=0&view=Fit';
      sources.querySelector('button')?.remove();
      sheets.replaceChildren(frame);
    }
  }
  for(const button of page.querySelectorAll('[data-vf-preview]')){
    const row=button.closest('article');
    const original=row.querySelector('.vf-original');
    if(!original)continue;
    button.hidden=false;
    button.addEventListener('click',()=>{
      const name=row.querySelector('.vf-name').textContent;
      const title=name+' · '+row.querySelector('.vf-lab').textContent;
      const images=[...row.querySelectorAll('.vf-sheet')];
      viewer.querySelector('h2').textContent=name;
      viewer.querySelector('header p').textContent=row.querySelector('.vf-lab').textContent+' · '+row.dataset.reportDate;
      sources.replaceChildren(original.cloneNode(true));
      sheets.replaceChildren();
      sheets.tabIndex=0;
      previous=button;
      viewer.showModal();
      sheets.scrollTop=sheets.scrollLeft=0;
      close.focus();
      if(images.length){
        for(const [i,source] of images.entries()){
          const img=document.createElement('img');
          img.alt=title+' · '+text('Sheet ','Page ')+(i+1);
          img.referrerPolicy='no-referrer';
          img.src=source.href;
          sheets.append(img);
        }
        magnification();
      }else previewPdf(row,title,original);
    });
  }
  close.addEventListener('click',()=>viewer.close());
  viewer.addEventListener('click',event=>{if(event.target===viewer)viewer.close()});
  viewer.addEventListener('close',()=>{
    dispose?.();dispose=undefined;
    sheets.classList.remove('vf-zoom');
    sheets.replaceChildren();
    previous?.focus({preventScroll:true});
  });
})();
