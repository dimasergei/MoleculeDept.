'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {validReport, safeUrl, reportSourceUrl} = require('../../supplier-coas.js');
const results = require('../../data/coa-results.json');
const source = require('../../data/supplier-coas.json');
const origin = 'https://getpurelabs.com';
const reader='report-'+require('pdfjs-dist/package.json').version;
const art = '/assets/pure-variants/ghk-cu-0.webp';
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const natural = new Intl.Collator('en', {numeric:true});
const options = pairs => pairs.map(([value,label]) => '<option value="'+esc(value)+'">'+esc(label)+'</option>').join('');
const choices = values => options([...new Set(values)].sort(natural.compare).map(value=>[value,value]));
const icon = d => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>';
const arrow = icon('m9 5 7 7-7 7');
const plus = icon('M5 12h14M12 5v14');
const date = value => value ? '<time datetime="'+esc(value)+'">'+esc(value)+'</time>' : '';
const external = (url,label,cls='') => !safeUrl(url) ? '' :
  '<a class="'+cls+'" href="'+esc(safeUrl(url))+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">'+
  esc(label)+'<span aria-hidden="true"> ↗</span><span class="vf-sr"> (opens in a new tab)</span></a>';

function report(r) {
  // A result transcribed from an older revision must never be attributed
  // to a different document. The publisher's original remains available.
  const result = results[r.id]?.document_sha256 === r.sha256 ? results[r.id] : {};
  const images = r.document_type === 'images';
  const sheetLinks = images ? r.document_pages.map((url,i)=>external(url,'Sheet '+(i+1),'vf-sheet')).join('') : '';
  const searchable = [r.product, r.product_id, r.size, r.sample_name, r.lot, r.report_id, r.lab_name, r.supplier, r.supplier_sku, r.publisher, r.report_client].join(' ');
  const fields = [
    ['Reported lot',r.lot],['Report ID',r.report_id],['Laboratory',r.lab_name],['Date issued',r.report_date],
    ['Sample name',r.sample_name],['Supplier',r.supplier],['Report client',r.report_client],['Certificate publisher',r.publisher],
    ['Supplier SKU',r.supplier_sku],['Sample purity',result.purity],['Method',result.methods?.join(' · ')],
    [result.test_label || 'Test date',result.test_date],['Reported manufacturer',r.reported_manufacturer],
    ['Fulfilled-lot match','Not confirmed']
  ];
  const warning = r.verification_status === 'supplier_original_inspected_lab_confirmation_unavailable';
  const item = '/product/'+encodeURIComponent(r.product_id)+'?size='+encodeURIComponent(r.size);
  return `<article id="report-${esc(r.id)}" class="vf-report report-card" data-pure-report="${esc(r.id)}"
    data-report-search="${esc(searchable)}" data-report-product="${esc(r.product_id)}" data-report-size="${esc(r.size)}"
    data-report-laboratory="${esc(r.lab_name)}" data-report-supplier="${esc(r.supplier_id)}"
    data-report-lot="${esc(r.lot)}" data-report-date="${esc(r.report_date)}" data-test-date="${esc(result.test_date||'')}">
    <details>
      <summary><span class="vf-name">${esc(r.product)} <small>${esc(r.size)}</small></span>
        <span class="vf-lab">${esc(r.lab_name)}</span><span class="vf-date">${date(r.report_date)}</span>${plus}</summary>
      <div class="vf-detail">
        <p>Supplier sample${r.id.startsWith('ypb-')?' · Publisher-issued certificate':''}</p>
        <dl>${fields.filter(([,v])=>v).map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')}</dl>
        ${warning?'<p>Independent laboratory confirmation was unavailable for this report.</p>':''}
        <div class="vf-links">
          <button class="pill" data-vf-preview aria-haspopup="dialog" type="button" hidden>Preview report</button>
          ${external(reportSourceUrl(r),images?'Open supplier record':'Open original PDF','vf-original')}
          ${sheetLinks}${external(r.verification_url,'Certificate verification')}
          <a href="${esc(item)}">View product ${arrow}</a>
        </div>
      </div>
    </details>
  </article>`;
}

function page(products,rows) {
  const names = new Map(products.map(p=>[p.id,p.name]));
  for (const r of rows) if (!names.has(r.product_id)) names.set(r.product_id,r.product);
  const current = options(products.map(({id,name})=>[id,name]));
  const all = options([...names].sort((a,b)=>natural.compare(a[1],b[1])));
  const sizes = choices([...rows.map(r=>r.size), ...products.flatMap(p=>p.options)]);
  const labs = choices(rows.map(r=>r.lab_name));
  const suppliers = options([...new Map(rows.map(r=>[r.supplier_id,r.supplier]))].sort((a,b)=>natural.compare(a[1],b[1])));
  const vial = '<img width="1254" height="1254" alt="" fetchpriority="high" src="'+art+'">';
  return `<section class="vf-hero" aria-labelledby="page-title">
    <div class="vf-wrap">
      <div class="vf-copy">
        <h1 id="page-title">Verify.</h1>
        <p>Find a certificate of analysis by the lot number on your label.</p>
        <div class="vf-links"><a href="#check-lot" class="pill">Check a lot</a><a href="#supplier-reports">Browse reports ${arrow}</a></div>
      </div>
      <div class="vf-studio" aria-hidden="true">
        <div class="vf-subject">${vial}<div class="vf-lens">${vial}<i></i></div></div>
      </div>
    </div>
  </section>
  <section class="vf-wrap vf-check" id="check-lot" data-coa-lot-lookup aria-labelledby="vf-check-title">
    <h2 id="vf-check-title">Match your lot.</h2>
    <p>Choose your product and enter the full lot number, including any dashes or leading zeros.</p>
    <form action="/coas" method="get" role="search" aria-label="Match a printed lot">
      <label>Product<select name="product" required><option value="">Choose a product</option>${current}</select></label>
      <label>Size or pack<select name="size" disabled><option value="">All sizes</option></select></label>
      <label>Printed lot number<input name="lot" id="lot-number" required maxlength="180" autocomplete="off" spellcheck="false" autocapitalize="characters"></label>
      <button type="submit" class="pill">Find exact lot</button>
    </form>
    <p class="vf-note">Only a verified Pure inventory certificate can match your lot. <a href="/customer-care">Request a report ${arrow}</a></p>
  </section>
  <section class="vf-library" aria-labelledby="vf-library-title" id="supplier-reports"><div class="vf-wrap">
    <h2 id="vf-library-title">Supplier reports.</h2>
    <p>These reports describe samples submitted by suppliers. They don’t verify the lot shipped with your order.</p>
    <form class="report-filters" role="search" aria-label="Filter supplier reports" action="/coas/search" method="get">
      <label class="vf-search"><span class="vf-sr">Search reports</span>${icon('M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6')}
        <input type="search" name="q" id="report-search" maxlength="120" autocomplete="off" placeholder="Compound, lot or report ID"></label>
      <label><span class="vf-sr">Product</span><select id="report-product" name="product"><option value="">All products</option>${all}</select></label>
      <label><span class="vf-sr">Size</span><select id="report-size" name="size"><option value="">All sizes</option>${sizes}</select></label>
      <details class="vf-filters"><summary>${icon('M3 7h10m4 0h4M3 17h4m4 0h10M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z')} Filters</summary>
        <div>
          <label>Laboratory<select name="lab" id="report-lab"><option value="">All laboratories</option>${labs}</select></label>
          <label>Supplier<select name="supplier" id="report-supplier"><option value="">All suppliers</option>${suppliers}</select></label>
          <label>Reported lot<input name="lot" id="report-lot" maxlength="120" autocomplete="off"></label>
          <label>Report or test date<input type="date" name="date" id="report-date"></label>
        </div>
      </details>
      <button class="pill" type="submit" data-server-search>Find reports</button>
    </form>
    <div class="vf-count"><p id="report-count" role="status" aria-atomic="true">${rows.length} supplier reports</p>
      <button type="button" data-reset-reports hidden>Clear filters</button></div>
    <div id="report-results">${rows.map(report).join('')}</div>
    <div id="report-empty" hidden><h3>No matching supplier reports.</h3><p>Try another search or <a href="/customer-care">request a report</a>.</p></div>
    <button class="vf-more" type="button" aria-controls="report-results" hidden>Show more reports ${plus}</button>
    <noscript><a href="/coas/search">Search all reports</a></noscript>
  </div></section>
  <section id="testing-methods-and-lots" class="vf-wrap vf-guide" aria-labelledby="vf-guide-title">
    <div class="vf-picture"><img src="/images/editorial/serial.webp" alt="" width="1600" height="1200" loading="lazy" decoding="async"></div>
    <div><h2 id="vf-guide-title">Reading a COA.</h2>
    <p>A report ID identifies a laboratory record. A lot number identifies a batch. Check both alongside the sample name, size and test date.</p>
    <div class="vf-links"><a data-coa-english="/research-documentation/reading-a-coa" data-coa-french="/fr/guides/reading-coa" href="/research-documentation/reading-a-coa">Read the guide ${arrow}</a>
    <a href="/testing-process">Testing process ${arrow}</a></div></div>
  </section>
  <p class="vf-ruo">For laboratory research only. Not for human or animal use.</p>
  <dialog data-reader="/assets/vendor/${reader}/" class="vf-viewer" aria-labelledby="vf-title">
    <div><header><div><h2 id="vf-title"></h2><p></p></div><button type="button" aria-label="Close report" autofocus>${icon('M6 6l12 12M6 18L18 6')}</button></header>
    <div class="vf-source"></div><div class="vf-document"></div></div>
  </dialog>`;
}

function generate(home,lot,assets) {
  const rows = source.reports.filter(validReport)
    .sort((a,b)=>b.report_date.localeCompare(a.report_date)||natural.compare(a.product,b.product));
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length,'Duplicate supplier report anchors');
  const {products} = JSON.parse(lot.match(/id="pure-lot-index">([^<]+)</)[1]);
  const dom = new JSDOM(home);
  const doc = dom.window.document;
  for (const node of doc.querySelectorAll('link[rel="preload"][as="image"],link[hreflang],script[type="application/ld+json"]')) node.remove();
  doc.querySelector('#series .brand').href='/';
  for (const a of doc.querySelectorAll('a[href="#catalog"]')) a.href='/#catalog';
  const main = doc.querySelector('#series #main');
  main.className = 'verify-page';
  main.innerHTML = page(products,rows);
  const url = origin+'/coas';
  const description = 'Look up a Pure inventory lot or browse supplier certificates of analysis by product, size, lot, laboratory and date.';
  doc.title = 'Verify | Lab Reports and Certificates of Analysis | Pure';
  doc.querySelector('link[rel="canonical"]').href = url;
  for (const [key,content] of Object.entries({description,'og:description':description,'twitter:description':description,
      'og:title':doc.title,'twitter:title':doc.title,'og:url':url,'og:image':origin+art,'twitter:image':origin+art,referrer:'no-referrer'})) {
    const attr=key.startsWith('og:')?'property':'name';
    const meta=doc.head.querySelector('meta['+attr+'="'+key+'"]')||doc.createElement('meta');
    meta.setAttribute(attr,key);
    meta.content=content;
    if (!meta.parentElement) doc.head.append(meta);
  }
  const schema=doc.createElement('script');
  schema.type='application/ld+json';
  schema.textContent=JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',url,name:doc.title,description,
    mainEntity:{'@type':'ItemList',name:'Supplier reports',numberOfItems:rows.length,
      itemListElement:rows.map((r,i)=>({'@type':'ListItem',position:i+1,url:url+'#report-'+r.id,name:r.product+' '+r.size+' · '+r.report_id}))}}).replace(/</g,'\\u003c');
  doc.head.append(schema);
  assert.equal(main.querySelectorAll('[data-pure-report]').length,rows.length);
  const html = dom.serialize().replace('</head>',()=>assets+'</head>');
  dom.window.close();
  return html;
}

function publishReader(out) {
  const src=path.dirname(require.resolve('pdfjs-dist/package.json'));
  const dir=path.join(out,'assets/vendor',reader);
  fs.mkdirSync(dir,{recursive:true});
  for(const file of ['pdf.min.mjs','pdf.worker.min.mjs']){
    const location=['legacy/build','build'].map(sub=>path.join(src,sub,file)).find(fs.existsSync);
    assert(location,'PDF reader asset missing '+file);
    fs.copyFileSync(location,path.join(dir,file));
  }
  for(const asset of ['LICENSE','standard_fonts','wasm','cmaps']){
    const location=path.join(src,asset);
    if(fs.existsSync(location))fs.cpSync(location,path.join(dir,asset),{recursive:true});
  }
}

function publish({out,config,home,family,lot,lineup,chrome,verify,shell}) {
  publishReader(out);
  const files = config.rewrites.filter(r=>r.source==='/coas'&&r.destination.endsWith('.html')).map(r=>r.destination);
  assert(files.length,'Missing Verify route');
  const html = generate(home,lot,family+lineup+lot+chrome+verify);
  for (const file of new Set(files)) {
    const dest=path.join(out,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,html);
  }
  // The dynamic lot and archive views retain the server matcher, redirects
  // and privacy headers. Only the scoped stylesheet is needed there.
  const tag=verify.match(/<link [^>]+>/)[0];
  fs.writeFileSync(shell,fs.readFileSync(shell,'utf8').replace('<!-- end collection assets -->',tag+'<!-- end collection assets -->'));
}
module.exports = {generate,publish};
