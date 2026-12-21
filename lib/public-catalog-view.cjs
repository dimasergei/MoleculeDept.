'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pricing = require('../display-pricing.js');
const {renderProductCard} = require('../storefront-v2.js');
const {storefrontStock, stockText} = require('./product-availability.cjs');
const {publicPriceMarkup} = require('./public-price-markup.cjs');
const {safeUrl, validReport, selectReports} = require('../supplier-coas.js');
const records = require('../data/supplier-coas.json').reports.filter(validReport);
const transcriptions = require('../data/coa-results.json');
// Only associate a transcription with the exact document it was read from.
const results = Object.fromEntries(records.filter(r=>r.sha256&&transcriptions[r.id]?.document_sha256===r.sha256).map(r=>[r.id,transcriptions[r.id]]));
const {imageSheets} = require('./supplier-report-media.cjs');
const {serverIndex,match,lotKey} = require('../scripts/collection/lot.cjs');
const categories = new Map([['injectables', 'Research compounds'], ['supplies', 'Laboratory supplies']]);
const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
const priceCents = (value, currency) => currency === 'CAD' ? pricing.cadCents(Math.round(value * 100)) : Math.round(value * 100);
const catalog = () => require('./catalog.json');
const slug = p => '/product/' + encodeURIComponent(p.id);
const bySize = (p, v, currency) => (currency === 'CAD' ? '/ca' : '') + slug(p) + '?size=' + encodeURIComponent(v.size);
const distinct = list => [...new Set(list.filter(Boolean))].sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
const read = (params, name) => (params.get(name) || '').trim().slice(0,120);
const stock = (p,v) => storefrontStock(p.id,v).stock === 'in_stock';
const formatDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? '<time datetime="'+esc(iso)+'">'+esc(iso)+'</time>' : 'Not reported';
function link(base, values) {
  const q = new URLSearchParams();
  for (const [k,v] of Object.entries(values)) if (v) q.set(k, v);
  return esc(base + (q.size ? '?'+q.toString() : ''));
}
function select(name, label, entries, params, all='All') {
  const current = read(params,name);
  return '<label>'+esc(label)+'<select name="'+name+'"><option value="">'+esc(all)+'</option>'+entries.map(([value,label])=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>';
}
const options = a => distinct(a).map(x=>[x,x]);
function paginate(items, size, params, base, keys) {
  const total = Math.max(1,Math.ceil(items.length/size));
  const raw = Number(read(params,'page'));
  const page = Number.isInteger(raw) ? Math.max(1,Math.min(total,raw)) : 1;
  const keep = Object.fromEntries(keys.map(k => [k,read(params,k)]));
  const anchors = Array.from({length:total},(_,i)=>'<a href="'+link(base,{...keep,page:String(i+1)})+'" aria-label="Page '+(i+1)+'"'+(page===i+1?' aria-current="page"':'')+'>'+(i+1)+'</a>').join('');
  return { items:items.slice((page-1)*size,page*size), nav:total>1 ? '<nav class="pc-pager" aria-label="Result pages">'+anchors+'</nav>':'' };
}
function shopForm(params,site,currency) {
  const sizes=options(catalog().flatMap(p=>p.variants.map(v=>v.size)));
  return '<form action="/shop/browse" method="get" class="pc-filters" role="search" aria-label="Filter research products"><input name="currency" type="hidden" value="'+currency+'"><label>Product search<input type="search" name="q" maxlength="120" value="'+esc(read(params,'q'))+'"></label>'
    +select('category','Category',[...categories],params,'All categories')+select('group','Research area',options(Object.values(site.catalogGroups||{})),params,'All research areas')+select('size','Size',sizes,params,'All sizes')
    +'<label>Maximum price (<span data-display-currency="code">'+currency+'</span>)<input name="max" type="number" min="0" step="0.01" value="'+esc(read(params,'max'))+'"></label>'
    +select('stock','Availability',[['in-stock','Confirmed in stock']],params,'All listings')
    +select('sort','Sort order',[['low','Price, low to high'],['high','Price, high to low'],['name','Name, A–Z']],params,'Catalog order')
    +'<div class="pc-form-actions"><button class="ap-button" type="submit">Show products</button><a href="/shop/browse">Reset</a></div></form>';
}
function compareBox(p) {
  return '<label class="pc-compare" data-pc-enhance><input type="checkbox" data-compare="'+esc(p.id)+'"> Compare<span class="ap-sr"> '+esc(p.name)+'</span></label>';
}
function card(p, vs, currency, group) {
  const first = [...vs].sort((a,b)=>a.price-b.price)[0];
  const range = vs.length>1 ? vs[0].size+' – '+vs[vs.length-1].size : first.size;
  const status = storefrontStock(p.id, first).stock;
  const controls = '<p class="card-stock">' + esc(stockText(status)) + '</p><p class="pc-sizes">' + esc(range) + '</p><div class="pc-card-actions"><a class="ap-button" href="' + esc(bySize(p,first,currency)) + '">View options</a><button type="button" class="ap-button" data-pc-enhance ' + (status && status !== 'in_stock' ? 'disabled ' : '') + 'data-action="add" data-id="' + esc(p.id) + '" data-size="' + esc(first.size) + '" aria-label="' + esc('Add ' + p.name + ' ' + first.size + ' to cart') + '">Add ' + esc(first.size) + '</button>' + compareBox(p) + '</div>';
  // Keep the shared regional links, reviews and controls, without loading product artwork.
  return renderProductCard(p, first, {href:bySize(p,first,currency), group, extraClass:'pc-card', controls,
    price:publicPriceMarkup(Math.round(first.price * 100),{currency})}).replace(/<img\b[^>]*>/gi,'');
}
const shopKeys = ['q','category','group','size','max','stock','sort','currency'];
function shop(params,site,currency) {
  const query=read(params,'q').toLowerCase(),category=read(params,'category'),size=read(params,'size'),max=read(params,'max'),onlyStock=read(params,'stock')==='in-stock',sort=read(params,'sort');
  const group=read(params,'group');
  const rows=catalog().filter(p=>(!category||p.category===category)&&(!group||site.catalogGroups?.[p.group]===group||p.group===group)).map(p=>({p,variants:p.variants.filter(v=>(!size||v.size===size)&&(!max||priceCents(v.price,currency)<=Math.round(Number(max)*100))&&(!onlyStock||stock(p,v))&&(p.name+' '+p.id+' '+v.size).toLowerCase().includes(query))})).filter(r=>r.variants.length);
  const min = row=>Math.min(...row.variants.map(v=>v.price));
  if (sort==='low'||sort==='high') rows.sort((a,b)=>(sort==='low'?1:-1)*(min(a)-min(b)));
  if (sort==='name') rows.sort((a,b)=>a.p.name.localeCompare(b.p.name));
  const {items,nav}=paginate(rows,20,params,'/shop/browse',shopKeys);
  return '<div class="pc-page ap-container" data-public-catalog><header><h1>Research catalog</h1><p>Browse laboratory compounds and supplies by size and price. '+esc(site.ruo)+'</p></header>'+shopForm(params,site,currency)+'<h2 class="pc-result-count" id="pc-results-heading">'+rows.length+' product'+(rows.length===1?'':'s')+' · Prices in <span data-display-currency="code">'+currency+'</span>'+'</h2><div class="pc-grid" role="region" aria-labelledby="pc-results-heading">'+items.map(r=>card(r.p,r.variants,currency,site.catalogGroups?.[r.p.group])).join('')+'</div>'+(!items.length?'<p>No products match these filters. '+(onlyStock?'Unconfirmed stock is excluded. ':'')+'<a href="/shop">See the full catalog</a>.</p>':'')+nav+'<details class="pc-details"><summary>Where can I find a product report?</summary><p>Open <a href="/coas">Lab Testing &amp; COAs</a> and filter by compound or report lot.</p></details></div>';
}

function originals(r) {
  if (r.document_type === 'images') {
    const source = safeUrl(r.source_library_url);
    return imageSheets(r) + ' <button type="button" class="pc-preview" data-pc-enhance data-preview-report="' + esc(r.id) + '" aria-haspopup="dialog">Full-screen preview</button>' +
      (source ? ' <a href="' + esc(source) + '" target="_blank" rel="noopener noreferrer">Supplier source<span class="ap-sr"> for ' + esc(r.report_id) + ', opens in a new tab</span></a>' : '');
  }
  const url = esc(safeUrl(r.document_url));
  return '<button type="button" class="pc-preview" data-pc-enhance data-preview-report="'+esc(r.id)+'" data-document-url="'+url+'" aria-haspopup="dialog">Preview</button> <a href="'+url+'" target="_blank" rel="noopener noreferrer">Original PDF<span class="ap-sr">, '+esc(r.report_id)+', opens in a new tab</span></a>';
}
function reportRows(list) {
  if (!list.length) return '<p>No supplier reports match this selection.</p>';
  return '<div class="pc-table-scroll" role="region" aria-label="Supplier report results" tabindex="0"><table class="pc-reports"><caption class="ap-sr">Supplier-submitted samples and original reports</caption><thead><tr><th scope="col">Product / size</th><th scope="col">Reported lot</th><th scope="col">Dates</th><th scope="col">Sample purity</th><th scope="col">Laboratory</th><th scope="col">Report</th></tr></thead><tbody>'+list.map(r=>{
    const a=results[r.id]||{};
    return '<tr><th scope="row"><a href="'+esc(slug({id:r.product_id}))+'">'+esc(r.product)+'</a><small>'+esc(r.size)+'</small></th><td data-label="Lot">'+esc(r.lot)+'</td><td data-label="Dates">Reported '+formatDate(r.report_date)+'<small>'+esc(a.test_label||'Tested')+' '+(a.test_date?formatDate(a.test_date):'— see original')+'</small></td><td data-label="Sample purity">'+esc(a.purity||'See original report')+'</td><td data-label="Laboratory">'+esc(r.lab_name)+'<small>'+esc((a.methods||[]).join(' · '))+'</small></td><td data-label="Report">'+originals(r)+'<small>'+esc(r.report_id)+'</small><small>'+esc(r.supplier)+'</small>'+(r.id.startsWith('ypb-')?'<small>Publisher-issued certificate</small>':'')+'</td></tr>';
  }).join('')+'</tbody></table></div>';
}
const lotLimit = 180;
function inventoryReports(params,index) {
  if (!index.certificates.length) return '';
  const product=read(params,'product'),size=read(params,'size'),lot=read(params,'lot').toLowerCase(),lab=read(params,'lab'),date=read(params,'date');
  const terms=read(params,'q').toLowerCase().split(/\s+/).filter(Boolean);
  const entries=[];
  for (const report of index.certificates) {
    const p=index.products.find(p=>p.id===report.product_id);
    if ((product&&p.id!==product)||(size&&report.size!==size)||(lab&&lab!==report.lab_name)||(date&&date!==report.report_date)||(lot&&!report.lot.toLowerCase().includes(lot))) continue;
    const searchable=[p.name,report.size,report.report_id,report.lab_name,report.lot].join(' ').toLowerCase();
    if (!terms.every(t=>searchable.includes(t))) continue;
    const path=link('/coas',{product:p.id,size:report.size,lot:report.lot});
    entries.push('<li><a href="'+path+'">'+esc(p.name+' '+report.size+' · '+report.lot)+'</a> · '+esc(report.lab_name)+' · '+formatDate(report.report_date)+'</li>');
  }
  return entries.length?'<section><h2>Published Pure inventory lot reports</h2><ul>'+entries.join('')+'</ul></section>':'';
}
function lotLookup(params,site,shell) {
  const index=serverIndex(shell);
  const products=index.products.map(p=>[p.id,p.name]);
  const product=params.get('product'),size=params.get('size');
  const chosen=index.products.find(p=>p.id===product);
  const lot=lotKey(params.get('lot'));
  const {state,rows}=match(index,params);
  const form='<form class="pc-filters" action="/coas" method="get" role="search" aria-label="Match a printed lot">'
    +select('product','Product',products,params,'Choose a product').replace('<select name="product">','<select name="product" required>')
    +select('size','Size or pack',options(chosen?.options||[]),params,'All sizes')
    +'<label>Lot number<input name="lot" id="lot-number" required maxlength="'+lotLimit+'" value="'+esc(lot)+'"></label>'
    +'<div class="pc-form-actions"><button class="ap-button" type="submit">Find exact lot</button><a href="/coas/search">Search all reports</a></div></form>';
  const head='<div class="pc-page ap-container" data-coa-lot-lookup><header><h1>Match your lot</h1><p>'+esc(site.testing.scope.replace(/\bPURE\b/g,'Pure'))+'</p></header>'+form;
  const foot='<p>'+esc(site.ruo)+'</p></div>';
  const result=(title,body)=>head+'<section data-lot-response aria-labelledby="pc-lot-result"><h2 id="pc-lot-result">'+title+'</h2>'+body+'</section>'+foot;
  if(!params.has('lot'))return head+'<p>Enter the full lot number as printed on the label.</p>'+foot;
  if(!chosen||state==='invalid')return result('Check the product and lot','<p>Choose a product and enter the full lot number as printed on the label.</p>');
  if(state==='ambiguous')return result('Choose the size','<p>Several sizes share this lot number. Select the exact size on your label.</p>');
  const supplier=records.filter(r=>r.product_id===product&&lotKey(r.lot)===lot&&(!size||r.size===size))
    .sort((a,b)=>(b.report_date||'').localeCompare(a.report_date||''));
  const inventory=rows.length?'<ul>'+rows.map(r=>'<li><strong>'+esc(chosen.name+' · '+r.size+' · Lot '+r.lot)+'</strong><br>'+
    esc(r.lab_name+' · '+r.report_id)+' · '+formatDate(r.report_date)+'<br><a href="'+esc(r.document_url)+'" rel="noreferrer">Open certificate</a></li>').join('')+
    '</ul><p>This match does not identify which lot was shipped with an order.</p>':'<p>No verified Pure inventory certificate matches this label.</p>';
  return result(rows.length?'Verified Pure inventory lot':'No exact lot match',inventory+
    '<p><a href="/customer-care">Request your lot’s report</a> if you need help confirming which document applies to your order.</p>'+
    (supplier.length?'<section><h3>Supplier reference reports</h3><p>These samples share a printed lot number. They do not verify a Pure inventory lot or an order.</p>'+reportRows(supplier)+'</section>':''));
}
const coaKeys = ['q','lot','product','size','date','lab','supplier'];
function archive(params,site,html) {
  params = new URLSearchParams(params);
  if (!params.has('q') && params.has('query')) params.set('q',read(params,'query'));
  if (!params.has('lab') && params.has('laboratory')) params.set('lab',read(params,'laboratory'));
  const traceExample=records.find(r=>r.id==='pd-nad-500mg-research-peptide');
  const p=read(params,'product'),size=read(params,'size'),lab=read(params,'lab'),supplier=read(params,'supplier'),lot=read(params,'lot').toLowerCase(),date=read(params,'date');
  const filtered=selectReports(records,{product:p,size,laboratory:lab,supplier,query:read(params,'q')})
    .filter(r=>(!lot||r.lot.toLowerCase().includes(lot))&&(!date||r.report_date===date||results[r.id]?.test_date===date))
    .sort((a,b)=>(b.report_date||'').localeCompare(a.report_date||'')||a.product.localeCompare(b.product));
  const {items,nav}=paginate(filtered,20,params,'/coas/search',coaKeys);
  const form='<form class="pc-filters" action="/coas/search" method="get" role="search" aria-label="Filter lab reports"><label>Search reports<input name="q" type="search" maxlength="120" value="'+esc(read(params,'q'))+'"></label>'
    +select('product','Compound',catalog().map(p=>[p.id,p.name+(p.category==='supplies'?' '+p.variants[0].size:'')]),params,'All compounds')+select('size','Size',options(records.map(r=>r.size)),params,'All sizes')
    +'<label>Reported lot<input name="lot" maxlength="120" value="'+esc(read(params,'lot'))+'"></label><label>Report or test date<input name="date" type="date" value="'+esc(date)+'"></label>'
    +select('lab','Laboratory',options(records.map(r=>r.lab_name)),params,'All laboratories')+select('supplier','Supplier',[...new Map(records.map(r=>[r.supplier_id,r.supplier]))],params,'All suppliers')
    +'<div class="pc-form-actions"><button class="ap-button" type="submit">Find reports</button><a href="/coas/search">Reset</a></div></form>';
  return '<div class="pc-page ap-container" data-coa-archive><header><h1>Lab Testing &amp; COAs</h1><p>'+esc(site.testing.scope.replace(/\bPURE\b/g,'Pure'))+'</p></header>'+form+inventoryReports(params,serverIndex(html))+'<section><h2>Supplier reports <span>('+filtered.length+')</span></h2>'+reportRows(items)+nav+'</section><section class="pc-guide"><h2>How to read a COA</h2><p>Match the compound, size and printed lot to the label. A report ID identifies the laboratory record. The test date and the issue date can differ.</p><p>Read the method, units and result together. Chromatographic area purity describes the tested sample under the stated conditions. Mass spectrometry can support an identity assignment. Check the original for chromatograms, spectra and any exclusions.</p>'+(traceExample?'<p><a href="'+esc(safeUrl(traceExample.document_url))+'">See the HPLC chromatogram and mass spectrum in the Bioviridian NAD+ sample report</a>.</p>':'')+'<details class="pc-details"><summary>How do I request the report for an order?</summary><p>Send <a href="/contact">Pure support</a> the order number and the lot printed on the vial so the team can check for a matching release document.</p></details><p>'+esc(site.ruo)+'</p></section></div>';
}

function handle(req,res,params) {
  if (req.method!=='GET'&&req.method!=='HEAD') {
    res.setHeader('Allow','GET, HEAD');
    return res.status(405).end();
  }
  const {site}=require('./public-site.cjs');
  const country = require('./display-locale').country(req).country;
  const requested = read(params, 'currency');
  const currency = ['USD','CAD'].includes(requested) ? requested : pricing.currencyForCountry(country);
  const isArchive=params.get('catalog_view')==='coas';
  const isLot=isArchive&&params.get('view')==='lot';
  const route=isArchive?'/coas':'/shop';
  const title=isLot?'Match Your Lot | Pure':isArchive?'Lab Report Search | Pure':'Browse Research Products | Pure';
  const description=isLot?'Find published reports by product and exact lot number.':isArchive?'Search supplier laboratory reports by compound, size, lot, date and laboratory.':'Filter research compounds and laboratory supplies by size, category, price and confirmed availability.';
  let html=fs.readFileSync(path.join(__dirname,'public-catalog-shell.html'),'utf8')
    .replace(/<html\b([^>]*)>/i,(_,attributes)=>'<html'+attributes.replace(/\sdata-pure-display-country=(?:"[^"]*"|'[^']*')/gi,'')+(country?' data-pure-display-country="'+country+'"':'')+'>')
    .replace(/<title\b[^>]*>[^<]*<\/title>/i,'<title data-pure-page-title>'+title+'</title>')
    .replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/gi,'')
    .replace(/<meta\b(?=[^>]*\b(?:name|property)=["'](?:description|robots|og:(?:url|title|description)|twitter:(?:title|description))["'])[^>]*>/gi,'')
    .replace('</head>','<meta name="robots" content="noindex,follow"><meta name="description" content="'+description+'"><link rel="canonical" href="'+esc(site.origin+route)+'"><meta property="og:title" content="'+title+'"><meta property="og:description" content="'+description+'"><meta property="og:url" content="'+esc(site.origin+route)+'"><meta name="twitter:title" content="'+title+'"><meta name="twitter:description" content="'+description+'"></head>');
  const publicPath=isLot?'/coas':isArchive?'/coas/search':'/shop/browse';
  const saved=new URLSearchParams();
  const invalidLot=isLot && ['product','size','lot'].some(key=>params.getAll(key).length>1 ||
    /[\p{Cc}\p{Cf}]/u.test(params.get(key)||'') || (params.get(key)||'').length>lotLimit);
  for(const key of (isLot?['product','size','lot']:isArchive?[...coaKeys,'query','laboratory','page']:[...shopKeys,'page'])){
    const value=isLot ? (invalidLot ? '' : params.get(key)||'') : read(params,key);
    if(value||(isLot&&params.has(key)))saved.set(key,value);
  }
  const returnTo=publicPath+(saved.size?'?'+saved:'');
  html=html.replace(/(name="returnTo" value=")[^"]*/g,(_,start)=>start+esc(returnTo))
    .replace(/(age_gate=prompt(?:&amp;|&)returnTo=)[^"&]*/g,(_,start)=>start+encodeURIComponent(returnTo));
  const content=isLot?lotLookup(params,site,html):isArchive?archive(params,site,html):shop(params,site,currency);
  html=html.replace('<!-- public-catalog-results -->',()=>content);
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('Cache-Control','private, no-store');
  if(isLot) res.setHeader('Referrer-Policy','no-referrer');
  return res.status(200).end(req.method==='HEAD'?undefined:html);
}
module.exports.handle=handle;
