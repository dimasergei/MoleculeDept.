'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const {identitySummaries} = require('../../lib/product-static-content.cjs');
const introductions = require('./product-intros.json');
const {renderProductCard} = require('../../storefront-v2.js');
const {imageSheets} = require('../../lib/supplier-report-media.cjs');
const {storefrontStock, stockText} = require('../../lib/product-availability.cjs');
const {restoreBlendComparison} = require('./detail-refinement.cjs');

const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
const normalize = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-‐‑‒–—]/g, '').replace(/(\d)\s+(?=mg\b|mcg\b|ml\b|iu\b)/g, '$1').replace(/[^a-z0-9.+/]+/g, ' ').trim();
const cents = value => Math.round(value * 100);

function createCommerceContext({root, nativeDocuments, manifest}) {
  if (!(nativeDocuments instanceof Map) || !Array.isArray(manifest)) throw new TypeError('Native documents and the page manifest are required.');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'lib/catalog.json'), 'utf8'));
  const browserCatalog = JSON.parse(vm.runInNewContext(fs.readFileSync(path.join(root, 'products.js'), 'utf8') + '\nJSON.stringify(CATALOG)', Object.create(null), {timeout: 1000}));
  if (JSON.stringify(catalog) !== JSON.stringify(browserCatalog)) throw new Error('The server and browser catalogs must match before publishing commerce pages.');
  const byId = new Map();
  for (const product of catalog) {
    if (!/^[a-z0-9-]+$/.test(product.id) || byId.has(product.id) || !product.variants?.length) throw new Error('Invalid catalog product.');
    const sizes = new Set();
    for (const variant of product.variants) {
      if (!variant.size || sizes.has(variant.size) || [variant.price, variant.bulk_price ?? variant.price].some(value => !Number.isFinite(value) || value <= 0 || Math.abs(value * 100 - cents(value)) > 1e-7)) throw new Error('Invalid catalog size or price for ' + product.id + '.');
      sizes.add(variant.size);
    }
    byId.set(product.id, product);
  }
  const supplier = require(path.join(root, 'supplier-coas.js'));
  const reportData = JSON.parse(fs.readFileSync(path.join(root, 'data/supplier-coas.json'), 'utf8'));
  if (!reportData.reports.every(supplier.validReport)) throw new Error('Every published supplier reference must have a safe original document and an unconfirmed inventory-lot link.');
  const reports = reportData.reports;
  const publicPriceMarkup = require(path.join(root, 'lib/public-price-markup.cjs')).publicPriceMarkup;
  const pricing = require(path.join(root, 'display-pricing.js'));
  const quantity = require(path.join(root, 'quantity-pricing.js'));
  const images = new Map(JSON.parse(fs.readFileSync(path.join(root, 'assets/products-pure/manifest.json'), 'utf8')).map(row => [JSON.stringify([row.product_id, row.size]), '/' + row.file.replace(/^\//, '')]));
  const packageShop = new JSDOM(fs.readFileSync(path.join(root, 'redesign/package/site/shop/index.html'), 'utf8'));
  const groupById = new Map();
  const cardTemplates = new Map();
  for (const card of packageShop.window.document.querySelectorAll('[data-shop-card]')) {
    groupById.set(card.dataset.shopCard, card.querySelector('.product-type')?.textContent.trim() || byId.get(card.dataset.shopCard)?.group || '');
    cardTemplates.set(card.dataset.shopCard, card.outerHTML);
  }
  packageShop.window.close();
  const nativeReferences = new Map();
  for (const product of catalog) {
    const native = nativeDocuments.get('/product/' + product.id);
    const reference = native?.querySelector('[data-product-reference]');
    if (!reference) throw new Error('The current scientific reference is missing for ' + product.id + '.');
    nativeReferences.set(product.id, reference);
  }
  const productPages = new Set(manifest.filter(page => page.clean?.startsWith('/product/')).map(page => page.clean.slice('/product/'.length)));
  if (catalog.some(product => !productPages.has(product.id))) throw new Error('Every current catalog product must have a redesigned product page.');
  return {root, catalog, byId, reports, reportData, publicPriceMarkup, pricing, quantity, images, groupById, cardTemplates, nativeReferences, safeUrl: supplier.safeUrl};
}

function price(context, variant) {
  return context.publicPriceMarkup(cents(variant.price));
}

function bulkMarkup(context, product, variant) {
  const href = '/volume-pricing?product=' + encodeURIComponent(product.id) + '&amp;size=' + encodeURIComponent(variant.size);
  const usdCents = cents(variant.bulk_price ?? variant.price);
  const rows = [10, 50].map(units => {
    const gross = usdCents * units;
    const net = gross - context.quantity.bulkDiscountCents(gross, units);
    const unit = context.pricing.formatUsdCents(net / units, {currency:"USD"});
    return '<tr><th scope="row">' + (units === 10 ? '10–49' : '50+') + '</th><td>' + (context.quantity.bulkRate(units) / 100) + '% off</td><td data-pure-bulk-estimate data-bulk-usd-cents="' + usdCents + '" data-bulk-units="' + units + '">' + escape(unit) + '</td></tr>';
  }).join('');
  return '<details class="bulk-table"><summary>Volume pricing <span>10+ units</span></summary><p>Bulk rates apply to the bulk list price in <a data-volume-link href="' + href + '">Volume Pricing</a>. Sizes of one compound count together. Regular cart purchases use the displayed retail unit price.</p><table class="shop-specs"><caption>Bulk order estimates per unit</caption><thead><tr><th scope="col">Units per compound</th><th scope="col">Bulk rate</th><th scope="col">Unit estimate</th></tr></thead><tbody>' + rows + '</tbody></table><p>Shipping, applicable taxes and final totals are confirmed at checkout.</p><a data-volume-link href="' + href + '">Open Volume Pricing →</a></details>';
}

// Product panels share a visible shipping-lot caveat. Keep the original text
// for standalone search results and preserve every source-specific exception.
function panelScope(note) {
  return note
    .replace('Supplier source and report client are shown separately; current fulfillment lot is not assigned.', 'Supplier source and report client are shown separately.')
    .replace(' Current fulfillment lot is not assigned.', '')
    .replace(' No PURE fulfillment lot is assigned.', '');
}

function reportTable(reports,context,prefix='report-') {
  const scopeId=prefix+'scope';
  return '<div class="report-intake"><p id="'+scopeId+'">Reports describe the supplier’s submitted sample. To check your shipment, compare the lot number on the vial with the original report.</p><a href="/contact">Request the report for your lot →</a></div>'
    + '<table class="labs-reports" aria-describedby="'+scopeId+'"><caption class="commerce-sr">Supplier sample reports and original records</caption><thead><tr>'
    + ['Compound','Size','Lab','Report ID','Date','Status','Original'].map(text=>'<th scope="col">'+text+'</th>').join('')+'</tr></thead>'
    + reports.map(report=>renderReport(report,context,prefix)).join('')+'</table>';
}

const reportProductName = name => String(name ?? '').replace(/\bMOTS-C\b/g, 'MOTS-c');

function renderReport(report, context, prefix) {
  const productName = reportProductName(report.product);
  const firstSize = context.byId.get(report.product_id)?.variants[0]?.size;
  const sizeQuery = firstSize && firstSize === report.size ? '' : '?size=' + encodeURIComponent(report.size);
  const original = context.safeUrl(report.document_url);
  const library = context.safeUrl(report.source_library_url);
  const verification = context.safeUrl(report.verification_url);
  const unverified = report.verification_status === 'supplier_original_inspected_lab_confirmation_unavailable';
  const fields = [['Printed lot', report.lot], ['Report ID', report.report_id], ['Laboratory', report.lab_name], ['Date issued', report.report_date || 'Not stated'], ['Supplier source', report.supplier], ['Report client', report.report_client], ['Certificate publisher', report.publisher]];

  if (unverified) fields.push(['Laboratory verification', 'Not independently confirmed']);
  if (report.reported_manufacturer) fields.push(['Reported manufacturer', report.reported_manufacturer]);
  const metadata = fields.filter(([, value]) => value).map(([label, value]) => '<div><dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd></div>').join('');
  const imageReport = report.document_type === 'images';
  const scope = report.match_note || 'This report describes the supplier-submitted sample. A match to PURE inventory or the lot supplied with your order is not confirmed.';
  // A published sample never proves which inventory lot was dispatched.
  const status = unverified ? 'Supplier report' : 'Sample reference';
  const documentLink = imageReport ? '<a href="'+escape(library)+'" target="_blank" rel="noopener noreferrer">Original source ↗</a>' :
    '<a href="'+escape(original)+'" target="_blank" rel="noopener noreferrer">Open original PDF ↗</a>';
  const cells = [productName, report.size, report.lab_name, report.report_id, report.report_date || 'Not stated'];
  const headingId = escape(prefix + report.id) + '-title';
  return '<tbody id="' + escape(prefix + report.id) + '" aria-labelledby="' + headingId + '" data-pure-report="' + escape(report.id) + '" data-report-product="' + escape(report.product_id) + '" data-report-size="' + escape(report.size) + '" data-report-laboratory="' + escape(report.lab_name) + '" data-report-supplier="' + escape(report.supplier_id) + '" data-report-search="' + escape(normalize([report.product, report.size, report.sample_name, report.lot, report.lab_name, report.report_id, report.supplier, report.report_client, report.supplier_sku].join(' '))) + '">' +
    '<tr>'+cells.map((v,i)=>i===0?'<th scope="row"><h3 class="labs-report-title" id="'+headingId+'">'+escape(v)+'<span class="commerce-sr"> '+escape(report.size+', '+report.report_id)+'</span></h3></th>':'<td data-label="'+['','Size','Lab','Report ID','Date'][i]+'">'+escape(v)+'</td>').join('')+
    '<td><span class="labs-chip">'+status+'</span></td><td>'+documentLink+'</td></tr>'+
    '<tr><td colspan="7"><details class="labs-report-info"><summary>Lot and report details<span class="commerce-sr"> for '+escape(productName+' '+report.size+', '+report.report_id)+'</span></summary>'+
    '<dl class="report-metadata">'+metadata+'</dl><p class="report-scope">'+escape(panelScope(scope))+'</p>' +
    (imageReport ? imageSheets({...report, product: productName}) : '') + '<div class="report-actions">' +
    (library ? '<a href="'+escape(library)+'" target="_blank" rel="noopener noreferrer">Supplier source ↗</a>' : '') +
    (verification ? '<a href="'+escape(verification)+'" target="_blank" rel="noopener noreferrer">Verify certificate ↗</a>' : '') +
    '<a href="/product/'+encodeURIComponent(report.product_id)+sizeQuery+'">View catalog item</a></div></details></td></tr></tbody>';
}

function variantImage(context, product, variant) {
  const src = context.images.get(JSON.stringify([product.id, variant.size]));
  if (!src) throw Error('Missing approved artwork for ' + product.id + ' ' + variant.size);
  return src;
}

function updateCard(card, context, used) {
  const product = context.byId.get(card.dataset.shopCard);
  if (!product) throw new Error('Unknown product card: ' + card.dataset.shopCard);
  used.add(product.id);
  const first = product.variants[0];
  const document = card.ownerDocument;
  const group = context.groupById.get(product.id) || product.group;
  const groupUrl = card.querySelector('.product-type')?.getAttribute('href');
  const heading = card.querySelector('.product-body h3') ? 'h3' : 'h2';
  const href = '/product/' + encodeURIComponent(product.id);
  const sizes = product.variants.length > 1
    ? '<select data-pure-card-size>' + product.variants.map(v => '<option>' + escape(v.size) + '</option>').join('') + '</select>'
    : '<span>' + escape(first.size) + '</span>';
  const controls = '<label class="card-size"><span class="commerce-sr">Size for ' + escape(product.name) + '</span>' + sizes + '</label>'
    + '<button class="card-add" type="button" data-quick-add disabled aria-label="Add ' + escape(product.name + ' ' + first.size) + ' to cart"><span aria-hidden="true">+</span></button>';
  const wrapper = document.createElement('template');
  wrapper.innerHTML = renderProductCard(product, first, {integrated:true, group, groupUrl, heading, href, controls,
    image:variantImage(context, product, first), price:price(context, first)});
  const rendered = wrapper.content.firstElementChild;
  Object.assign(rendered.dataset, {
    pureGroup:group, purePrice:String(cents(first.price)), pureSize:first.size
  });
  rendered.querySelector('.card-size').after(Object.assign(document.createElement('span'), {className:'card-stock', textContent:stockText(storefrontStock(product.id, first).stock)}));
  rendered.querySelector('.card-controls').after(Object.assign(document.createElement('p'), {className:'card-feedback', hidden:true}));
  rendered.querySelector('.card-feedback').setAttribute('role','status');
  card.replaceWith(rendered);
  return rendered;
}

function updateDetail(document, route, nativeDocument, context, used) {
  const detail = document.querySelector('[data-detail-product]');
  if (!detail) return;
  const product = context.byId.get(detail.dataset.detailProduct);
  if (!product || route !== '/product/' + product.id) throw new Error('Product detail does not match its current canonical route.');
  used.add(product.id);
  const first = product.variants[0];
  const reference = nativeDocument?.querySelector('[data-product-reference]') || context.nativeReferences.get(product.id);
  if (!reference) throw new Error('Product scientific notes are missing for ' + product.id);
  // The two reconstitution supply SKUs share a name but ship in different single-package volumes.
  const heading = product.form === 'supply' && product.variants.length === 1
    ? product.name + ' ' + first.size : product.name;
  document.querySelector('#page-title').textContent = heading;
  const intro = introductions[product.id];
  if (!intro) throw Error('Missing plain-language introduction for ' + product.id);
  const blurb = document.querySelector('.detail-blurb');
  blurb.textContent = intro;
  blurb.setAttribute('data-plain-intro', '');
  document.querySelector('#page-title').insertAdjacentHTML('afterend', '<a class="pure-review-summary" data-product-rating="' + escape(product.id) + '" href="#reviews">Product reviews</a>');
  document.querySelector('.detail-blurb').insertAdjacentHTML('afterend', '<p class="product-availability" data-variant-availability>' + escape(stockText(storefrontStock(product.id, first).stock)) + '</p>');
  document.querySelector('#detail-price').innerHTML = price(context, first) + ' <small>per unit</small>';
  const selector = document.querySelector('#detail-size');
  selector.innerHTML = product.variants.map(variant => '<option value="' + escape(variant.size) + '">' + escape(variant.size) + '</option>').join('');
  selector.dataset.pureDetailSize = product.id;
  const sizeField = selector.closest('label');
  const buttons = product.variants.map((v, i) => '<button type="button" data-size-choice="' + escape(v.size) + '" aria-pressed="' + (i === 0) + '">' + escape(v.size) + '</button>').join('');
  sizeField.insertAdjacentHTML('afterend', '<div class="size-picker" role="group" aria-label="Select size" hidden><span>Size</span>' + buttons + '</div>');
  const unitPrice = document.querySelector('#detail-price');
  sizeField.nextElementSibling.after(unitPrice);
  unitPrice.insertAdjacentHTML('afterend', '<p class="retail-currency">Retail unit price · <span data-pure-currency-label>USD</span></p>');
  const quantity = document.querySelector('#detail-quantity');
  quantity.setAttribute('min', '1'); quantity.setAttribute('max', '100'); quantity.setAttribute('step', '1');
  const add = document.querySelector('[data-add-product]');
  add.disabled = true;
  add.setAttribute('aria-describedby', 'pure-purchase-help');
  const feedback = document.querySelector('[data-cart-feedback]');
  feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite'); feedback.setAttribute('aria-atomic', 'true');
  document.querySelector('[data-detail-bulk]').innerHTML = bulkMarkup(context, product, first);
  const note = document.createElement('p');
  note.id = 'pure-purchase-help'; note.className = 'pure-purchase-note';
  note.innerHTML = 'Listed prices exclude shipping and applicable taxes. Final totals are shown at checkout. <a href="/shipping-policy">Shipping information</a>.';
  detail.querySelector('.intended-use').before(note);
  const facts = detail.querySelector('.purchase-facts');
  facts.append(Object.assign(document.createElement('a'), {href:'/payment-options', textContent:'Payment options →'}));
  if (product.category === 'injectables') {
    const plan = document.createElement('a');
    plan.textContent = 'Subscribe & Save →';
    plan.dataset.monthlySelection = '';
    plan.href = '/subscribe-and-save?product=' + encodeURIComponent(product.id) + '&size=' + encodeURIComponent(first.size);
    facts.append(plan);
  }
  note.after(facts);
  detail.querySelector('.detail-wholesale')?.remove();
  const sticky = document.createElement('aside');
  sticky.className = 'sticky-purchase';
  sticky.hidden = true;
  sticky.setAttribute('aria-label','Selected product');
  sticky.innerHTML = '<span><strong>' + escape(product.name) + '</strong><small data-sticky-selection></small></span><button type="button" class="button" data-add-product="' + escape(product.id) + '" aria-describedby="pure-purchase-help" disabled>Add to cart</button>';
  document.querySelector('main').append(sticky);
  const overview = document.querySelector('#panel-overview');
  overview.replaceChildren(document.importNode(reference, true));
  overview.firstElementChild.classList.add('pure-product-reference');
  const technical = document.createElement('p');
  technical.className = 'detail-technical';
  technical.textContent = identitySummaries[product.id] || product.blurb;
  blurb.after(technical);
  const specs = document.querySelector('#panel-specs');
  specs.innerHTML = '<h2>Catalog specifications</h2><table class="shop-specs"><tbody><tr><th scope="row">Material</th><td>' + escape(product.name) + '</td></tr><tr><th scope="row">Research group</th><td>' + escape(context.groupById.get(product.id) || product.group) + '</td></tr><tr><th scope="row">Selected size</th><td data-selected-size>' + escape(first.size) + '</td></tr><tr><th scope="row">Available sizes</th><td>' + product.variants.map(variant => escape(variant.size)).join(' · ') + '</td></tr><tr><th scope="row">Display currency</th><td data-pure-currency-label>USD</td></tr></tbody></table>';
  document.querySelector('#panel-shipping').innerHTML = '<h2>Shipping</h2><p>Enter your delivery address at checkout to see available carrier services, rates and applicable taxes. Review our <a href="/shipping-policy">shipping policy</a> for destination and order requirements.</p>';
  const relatedReports = context.reports.filter(report => report.product_id === product.id);
  const reportLink = document.getElementById('detail-reports');
  if (reportLink) {
    for (const option of selector.options) {
      const report = relatedReports.find(row => row.size === option.value);
      if (report) option.dataset.reportId = report.id;
    }
    const chosen = selector.selectedOptions[0];
    const query = new URLSearchParams({product:product.id, size:chosen.value});
    const record = chosen.dataset.reportId;
    reportLink.href = '/coas?' + query + (record ? '#report-' + encodeURIComponent(record) : '');
    const label = document.createElement('span');
    label.dataset.reportLinkLabel = '';
    label.textContent = record ? 'Supplier sample report · ' + chosen.value : 'No exact supplier report · ' + chosen.value;
    reportLink.replaceChildren(label);
    reportLink.setAttribute('aria-live', 'polite');
  }
  const documents = document.querySelector('#panel-documents');
  documents.innerHTML = '<h2>Supplier documentation</h2>' +
    (relatedReports.length ? reportTable(relatedReports, context, 'product-report-') :
      '<p>No matching supplier reference is currently published for this product. <a href="/contact">Request the report for your lot</a>.</p>')
    + '<p><a href="/coas?product=' + encodeURIComponent(product.id) + '">Browse the report archive for ' + escape(reportProductName(product.name)) + '</a>.</p>';
  const tabsRoot = document.querySelector('.detail-tabs');
  tabsRoot.insertAdjacentHTML('beforeend','<button role="tab" type="button" data-product-tab="reviews" id="tab-reviews" aria-selected="false" aria-controls="reviews" tabindex="-1">Reviews</button>');
  document.querySelector('#panel-documents').insertAdjacentHTML('afterend','<section id="reviews" role="tabpanel" aria-labelledby="tab-reviews"><h2>Product reviews</h2><div data-product-reviews="' + escape(product.id) + '"><p>Product ratings and feedback load here.</p><noscript><p>Enable JavaScript to view published reviews or <a href="/account/purchases?product_review=' + encodeURIComponent(product.id) + '">open your purchases</a> to check review eligibility.</p></noscript></div></section>');
  // Tabs enhance a complete document. No-JavaScript visitors can read every panel.
  for (const panel of document.querySelectorAll('[role="tabpanel"]')) { panel.hidden = false; panel.tabIndex = 0; }
  const tabs = document.querySelector('.detail-tabs');
  if (tabs) tabs.hidden = true;
  const image = detail.querySelector('.detail-image img');
  if (image) {
    image.src = variantImage(context, product, first);
    image.alt = product.name + ' ' + first.size + ' packaging';
    if (product.variants.length > 1) {
      const thumbs = product.variants.map((v, index) => '<button type="button" data-gallery-choice="' + escape(v.size) + '" aria-pressed="' + (index === 0) + '" aria-label="View ' + escape(product.name + ' ' + v.size) + '"><img src="' + escape(variantImage(context, product, v)) + '" alt="" width="40" height="48" loading="lazy"><span>' + escape(v.size) + '</span></button>').join('');
      image.closest('.detail-visual').insertAdjacentHTML('beforeend','<div class="size-gallery" role="group" aria-label="Product images by size" hidden>' + thumbs + '</div>');
    }
  }
  const noScript = document.createElement('noscript');
  noScript.innerHTML = '<p class="pure-purchase-note">Enable JavaScript to select a size and quantity for your cart, or <a href="/contact">contact PURE</a> for ordering assistance. Every current size and price is listed below.</p>';
  detail.querySelector('.shop-add-row').after(noScript);
}

function updateReports(document, context) {
  const results = document.querySelector('#report-results');
  if (!results) return;
  results.className = 'labs-report-library';
  results.innerHTML = reportTable(context.reports,context);
  const introduction = document.querySelector('.page-intro .lede');
  if (introduction) introduction.textContent = 'Search by compound, printed lot, or laboratory report ID. These supplier references describe submitted samples; none is linked to PURE inventory or a fulfilled order.';
  const filters = document.querySelector('.report-filters');
  // A product without a published report is a valid filter with zero matches.
  const productOptions = context.catalog.map(({id, name, variants}) => ({
    id, name: context.catalog.some(p => p.id !== id && p.name === name)
      ? name + ' · ' + variants.map(v=>v.size).join(', ') : name
  })).sort((a, b) => a.name.localeCompare(b.name));
  const supplierOptions = [...new Map(context.reports.map(report => [report.supplier_id, report.supplier])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  filters.insertAdjacentHTML('beforeend', '<label class="field">Product<select id="report-product"><option value="">All products</option>' + productOptions.map(product => '<option value="' + escape(product.id) + '">' + escape(reportProductName(product.name)) + '</option>').join('') + '</select></label><label class="field">Supplier source<select id="report-supplier"><option value="">All suppliers</option>' + supplierOptions.map(([id, name]) => '<option value="' + escape(id) + '">' + escape(name) + '</option>').join('') + '</select></label><button type="button" class="button secondary" data-reset-reports hidden>Clear filters</button>');
  document.querySelector('#report-lab').innerHTML = '<option value="">All laboratories</option>' + [...new Set(context.reports.map(report => report.lab_name))].sort().map(lab => '<option>' + escape(lab) + '</option>').join('');
  document.querySelector('#report-count').textContent = context.reports.length + ' supplier reports';
  document.querySelector('#report-count').setAttribute('aria-live', 'polite');
  results.insertAdjacentHTML('beforebegin','<noscript><p>The full archive below is unfiltered. Check the product and size on each report or <a href="/contact">request documentation</a>.</p></noscript>');
  results.insertAdjacentHTML('beforebegin', '<p class="pure-report-provenance">Supplier source and report client are shown separately. The four WBS-published report originals were inspected; independent laboratory verification was unavailable. <a href="/research-documentation/batch-numbers-and-lot-labels">How to match a lot</a>.</p>');
  results.insertAdjacentHTML('afterend', '<p id="report-empty" class="empty-state" hidden>No supplier reports match these filters. Clear the filters or <a href="/contact">request documentation</a>.</p>');
}

function transformCommerce({document, route, nativeDocument, context}) {
  const used = new Set();
  // Each featured filter has a useful static result, including neuroscience.
  const featured = document.querySelector('#featured-grid');
  if (featured) {
    const present = new Set([...featured.querySelectorAll('[data-shop-card]')].map(card => context.groupById.get(card.dataset.shopCard)));
    for (const button of document.querySelectorAll('[data-feature-group]')) {
      const group = button.dataset.featureGroup;
      if (!group || present.has(group)) continue;
      const product = context.catalog.find(product => context.groupById.get(product.id) === group);
      if (product && context.cardTemplates.has(product.id)) { featured.insertAdjacentHTML('beforeend', context.cardTemplates.get(product.id)); present.add(group); }
    }
    featured.insertAdjacentHTML('afterend', '<p class="commerce-sr" data-feature-count role="status" aria-live="polite"></p>');
  }
  if (route === '/collections/peptide-blends') {
    const main = document.querySelector('main');
    restoreBlendComparison(document, main, nativeDocument);
    const grid = main.querySelector('.pure-blend-grid');
    grid.className = 'product-grid shop-grid blend-comparison-grid';
    for (const item of grid.querySelectorAll('[data-collection-product]')) {
      const id = item.dataset.collectionProduct;
      const comparison = document.createElement('details');
      comparison.className = 'blend-strengths';
      comparison.innerHTML = '<summary>Compare strengths</summary>';
      comparison.append(item.querySelector('table'), item.querySelector('.pure-blend-links'));
      const card = document.createElement('article');
      card.dataset.shopCard = id;
      item.replaceWith(card);
      const rendered = updateCard(card, context, used);
      rendered.dataset.collectionProduct = id;
      rendered.append(comparison);
    }
  } else {
    for (const card of document.querySelectorAll('[data-shop-card]')) updateCard(card, context, used);
  }
  // Search uses the identical rendered controls, including their native cart bridge.
  if (route === '/search') {
    const templates = document.createElement('template');
    for (const source of context.cardTemplates.values()) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = source;
      const card = updateCard(wrapper.firstElementChild, context, used);
      templates.content.append(card);
    }
    templates.id = 'search-product-cards';
    document.body.append(templates);
  }
  updateDetail(document, route, nativeDocument, context, used);
  updateReports(document, context);
  const catalog = document.querySelector('#catalog-results');
  if (catalog) {
    document.querySelector('#catalog-count')?.setAttribute('aria-live', 'polite');
    catalog.insertAdjacentHTML('afterend', '<p id="catalog-empty" class="empty-state" hidden>No products match these filters. Try another name, size or research group.</p>');
    const groups = document.querySelector('#catalog-category');
    if (groups) {
      const initial = groups.value;
      const choices = [...new Set([...catalog.querySelectorAll('[data-shop-card]')].map(card => card.dataset.pureGroup))].sort();
      groups.innerHTML = '<option value="">All research groups</option>' + choices.map(group => '<option' + (group === initial ? ' selected' : '') + '>' + escape(group) + '</option>').join('');
    }
    for (const paragraph of document.querySelectorAll('.shop-intro p')) {
      if (/Prices are shown in USD\./.test(paragraph.textContent)) paragraph.innerHTML = 'Prices are displayed in <span data-pure-currency-label>USD</span>. Checkout confirms the payable currency and total. Open a product to compare its sizes and review the supplier’s original records.';
    }
    if (route === '/shop') {
      const lead = document.querySelector('.shop-intro h1 + p');
      lead.textContent = 'Compare research peptides, defined blends and laboratory supplies by compound, labelled strength and price. Choose a size on a card to see its packaging and availability.';
      const details = document.querySelector('.shop-intro details');
      details.querySelector('summary').textContent = 'Choosing a size and checking documentation';
      details.insertAdjacentHTML('beforeend', '<p>Use the <a href="/coas">certificate library</a> to match the material, labelled strength and printed lot to a report. The report describes the sample sent for testing. A supplier-submitted sample alone does not identify the lot shipped with an order.</p><p>For quantities across strengths of one compound, use <a href="/volume-pricing">Volume Pricing</a>. Research materials are for eligible laboratory purchasers. <a href="/shipping-policy">Shipping eligibility and carrier charges</a> depend on the destination.</p>');
    }
  }
  const lookup = document.querySelector('#home-report');
  if (lookup) {
    lookup.action = '/coas'; lookup.method = 'get';
    const field = lookup.querySelector('input');
    if (field) field.name = 'q';
    const archiveLink = lookup.querySelector('a[href*="coas"]');
    if (archiveLink) archiveLink.textContent = 'Browse all ' + context.reports.length + ' records';
  }
  for (const obsolete of document.querySelectorAll('[data-original-product], .pure-release-pdp-note')) obsolete.remove();
  for (const button of document.querySelectorAll('[data-quick-add]')) button.setAttribute('aria-label', button.getAttribute('aria-label').replace('demo cart', 'cart'));
  const products = context.catalog.filter(product => used.has(product.id)).map(product => {
    const id = product.id;
    return {id, name: product.name, group: product.group, variants: product.variants.map(variant => ({size: variant.size, usdCents: cents(variant.price), bulkUsdCents: cents(variant.bulk_price ?? variant.price), image: variantImage(context, product, variant), ...storefrontStock(id, variant)}))};
  });
  const payload = document.createElement('script');
  payload.id = 'pure-commerce-data'; payload.type = 'application/json';
  payload.textContent = JSON.stringify({version: 1, products, reportCount: context.reports.length}).replace(/</g, '\\u003c');
  document.body.append(payload);
  if (!document.querySelector('#app-status')) {
    const status = document.createElement('p'); status.id = 'app-status'; status.className = 'commerce-sr'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.setAttribute('aria-atomic', 'true'); document.body.append(status);
  }
  return {products: products.length, reports: document.querySelector('#report-results') ? context.reports.length : 0};
}

module.exports = {createCommerceContext, transformCommerce};
