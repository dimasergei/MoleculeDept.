'use strict';

const {navigation, header, footer} = require('../../lib/lab-shell.cjs');
const {TYPES} = require('../../lib/lab-accounts');
const {countryRates} = require('../../lib/delivery-options');
const {name: store, origin, support} = require('../../config/brand.json');
const esc = value => String(value ?? '').replace(/[&<>"]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[char]));
const money = value => '$' + value.toFixed(2);
const list = values => values.length < 2 ? values.join('') : values.slice(0, -1).join(', ') + ' and ' + values.at(-1);
const day = value => new Date(value + 'T00:00:00Z').toLocaleDateString('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'});
const ld = graph => `<script type="application/ld+json">${JSON.stringify({'@context': 'https://schema.org', '@graph': graph}).replace(/</g, '\\u003c')}</script>`;
const organization = {'@type': 'Organization', '@id': origin + '/#organization', name: store, url: origin + '/', email: support,
  logo: origin + '/assets/lab-store/icon-512.png', areaServed: {'@type': 'Country', name: 'United States'},
  contactPoint: {'@type': 'ContactPoint', contactType: 'customer support', email: support, url: origin + '/support'}};
const website = {'@type': 'WebSite', '@id': origin + '/#website', name: store, url: origin + '/', publisher: {'@id': organization['@id']}};

function document({path, title, description, body, graph = [], image = '/assets/lab-store/share.png', index = true, assets}) {
  const url = origin + path, full = path === '/' ? title : title + ' | ' + store;
  const page = {'@type': 'WebPage', '@id': url + '#webpage', url, name: full, description, isPartOf: {'@id': website['@id']}, publisher: {'@id': organization['@id']}};
  return `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(description)}">${index ? '' : '<meta name="robots" content="noindex,follow">'}
<link rel="canonical" href="${url}"><meta property="og:type" content="website"><meta property="og:site_name" content="${store}"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${origin + image}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff">${assets.head}
${index ? ld([organization, website, page, ...graph]) : ''}</head>
<body class="lab"><a class="lab-skip" href="#main">Skip to content</a>${header}<main id="main">${body}</main>${footer}</body></html>`;
}
const crumbs = (path, name, parent) => ({'@type': 'BreadcrumbList', itemListElement: [['Home', '/'], ...(parent ? [parent] : []), [name, path]]
  .map(([label, href], index) => ({'@type': 'ListItem', position: index + 1, name: label, item: origin + href}))});

// The label text. Digits after "_" are subscripts, and a sequence reads as one line.
const isFormula = item => item.code.some(row => row.includes('_')), isNamed = item => item.id === 'tb-500';
const code = item => esc(isFormula(item) && item.shelf === 'Peptides' ? item.code.join('') : item.code.join(' ')).replace(/_(\d+)/g, '<sub>$1</sub>');
const catalogNumber = item => 'No. ' + String(item.number).padStart(2, '0');
const from = product => (product.variants.length > 1 ? 'From ' : '') + money(Math.min(...product.variants.map(variant => variant.priceUSD)));
const card = (product, eager) => `<li class="lab-card"><a href="/product/${product.id}"><img src="${product.variants[0].image}" alt="${esc(product.name)} vial, ${esc(product.variants[0].sizeLabel)}" width="960" height="1200"${eager ? '' : ' loading="lazy"'}>
<span class="lab-card-name">${esc(product.name)}</span><span>${esc(product.variants.map(variant => variant.sizeLabel).join(', '))}</span><span>${from(product)}</span></a></li>`;
const lookup = heading => `<form class="lab-lookup" action="/lab-reports" method="get" role="search">
<${heading}>Look up a lot</${heading}><p>Enter the lot number or report number from a certificate.</p>
<div><label class="lab-sr" for="lot">Lot or report number</label><input id="lot" name="lot" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="80" required placeholder="Lot or report number"><button class="lab-button">Find report</button></div></form>`;

function home({products, reports}) {
  const lead = ['bpc-157', 'ghk-cu', 'tb-500', 'nad', 'retatrutide', 'tirzepatide', 'semax', 'mots-c'].map(id => products.find(product => product.id === id));
  return `<section class="lab-hero"><div><h1>Research peptides, filed by sequence.</h1>
<p>${products.length} materials in single vials for US laboratories. Every label names the material and its sequence, formula or type. Supplier lab reports are searchable by lot.</p>
<p class="lab-actions"><a class="lab-button" href="/peptides">See all peptides</a><a class="lab-button lab-plain" href="/lab-accounts">Apply for a lab account</a></p></div>
<img src="${lead[0].variants.at(-1).image}" alt="BPC-157 10 mg vial with a black ${store} label" width="960" height="1200" fetchpriority="high"></section>
<section class="lab-band">${lookup('h2')}</section>
<section class="lab-section"><div class="lab-heading"><h2>Peptides</h2><a href="/peptides">All ${products.length} products</a></div><ul class="lab-grid">${lead.map(product => card(product)).join('')}</ul></section>
<section class="lab-section lab-split"><div><h2>What our lab reports show</h2><p>We publish ${reports.length} supplier reports covering ${new Set(reports.map(report => report.product)).size} of our products. Each one names the testing laboratory, the sample, the lot and the date.</p><p><a href="/lab-reports">Browse lab reports</a></p></div>
<dl class="lab-facts"><div><dt>What was tested</dt><dd>The sample the supplier sent to the laboratory.</dd></div><div><dt>What it does not prove</dt><dd>A report for one lot says nothing about a different lot. None of the reports on file are matched to a ${store} inventory lot yet.</dd></div><div><dt>Before you order</dt><dd>Ask support which lot is in stock and what documentation exists for it.</dd></div></dl></section>
<section class="lab-section lab-split"><div><h2>Lab accounts</h2><p>Orders are open to approved US laboratories and businesses.</p><p><a class="lab-button" href="/lab-accounts">Apply for a lab account</a></p></div>
<ol class="lab-steps"><li><strong>Create a login</strong> with your work email and verify it.</li><li><strong>Tell us about your organization</strong> and the research the materials are for.</li><li><strong>We review it</strong> and email you a decision. Approved accounts can order right away.</li></ol></section>`;
}
function peptides({products}) {
  return `<section class="lab-intro"><h1>Peptides</h1><p>${products.length} research materials, sold by the vial. Prices are in US dollars. An approved <a href="/lab-accounts">lab account</a> is required to order.</p></section>
${[...new Set(products.map(product => product.shelf))].map(shelf => `<section class="lab-section">${shelf === 'Peptides' ? '<h2 class="lab-sr">Peptide vials</h2>' : `<h2>${shelf}</h2>`}<ul class="lab-grid">${products.filter(product => product.shelf === shelf).map((product, index) => card(product, index < 4 && shelf === 'Peptides')).join('')}</ul></section>`).join('')}`;
}
function reportTable(reports, named) {
  return `<div class="lab-table"><table><thead><tr>${named ? '<th scope="col">Product</th>' : ''}<th scope="col">Size</th><th scope="col">Laboratory</th><th scope="col">Lot</th><th scope="col">Report</th><th scope="col">Date</th></tr></thead><tbody>${reports.map(report =>
    `<tr data-find="${esc([report.lot, report.report, report.name].filter(Boolean).join('|').toLowerCase())}">${named ? `<th scope="row"><a href="/product/${report.product}">${esc(report.name)}</a></th>` : ''}<td>${esc(report.size)}</td><td>${esc(report.lab)}</td><td>${esc(report.lot || 'Not printed')}</td><td><a href="${esc(report.url)}" rel="noopener nofollow" target="_blank">${esc(report.report || 'View')}<span class="lab-sr"> (opens the report)</span></a></td><td>${day(report.date)}</td></tr>`).join('')}</tbody></table></div>`;
}
function product(item, reports) {
  const own = reports.filter(report => report.product === item.id), single = item.variants.length === 1, first = item.variants[0];
  return `<nav class="lab-crumbs" aria-label="Breadcrumb"><a href="/peptides">Peptides</a> / <span aria-current="page">${esc(item.name)}</span></nav>
<section class="lab-product" data-product><img data-photo src="${first.image}" alt="${esc(item.name)} vial, ${esc(first.sizeLabel)}" width="960" height="1200" fetchpriority="high">
<form data-buy><p class="lab-number">${catalogNumber(item)}</p><h1>${esc(item.name)}</h1>${isNamed(item) ? '' : `<p class="lab-code">${code(item)}</p>`}<p>${esc(item.description)}</p>
<fieldset><legend>Size</legend>${item.variants.map((variant, index) => `<label><input type="radio" name="size" value="${esc(variant.size)}" data-id="${variant.id}" data-image="${variant.image}" data-price="${money(variant.priceUSD)}" data-label="${esc(variant.sizeLabel)}"${index ? '' : ' checked'}><span>${esc(variant.sizeLabel)}</span><span>${money(variant.priceUSD)}</span></label>`).join('')}</fieldset>
<button class="lab-button" type="submit" data-add>Add to bag, ${money(first.priceUSD)}</button><p role="status" data-status></p>
<p class="lab-small">Approved US lab accounts only. <a href="/lab-accounts">Apply for an account</a></p>
<p class="lab-warning">For laboratory research only. Not for human or animal use. Not a drug, supplement, food or cosmetic.</p></form></section>
<section class="lab-section lab-split"><h2>Material details</h2><dl class="lab-facts"><div><dt>Material</dt><dd>${esc(item.name)}</dd></div><div><dt>Identity</dt><dd>${esc(item.description)}</dd></div>${isNamed(item) ? '' : `<div><dt>${item.shelf !== 'Peptides' ? 'Contents' : isFormula(item) ? 'Molecular formula' : 'Sequence'}</dt><dd>${code(item)}</dd></div>`}<div><dt>Catalog number</dt><dd>${catalogNumber(item)}</dd></div><div><dt>${single ? 'Size' : 'Sizes'}</dt><dd>${esc(list(item.variants.map(variant => variant.sizeLabel)))}</dd></div><div><dt>Format</dt><dd>${item.shelf === 'Peptides' ? 'Single vial' : 'Sealed container'}</dd></div><div><dt>Intended use</dt><dd>Laboratory research only</dd></div><div><dt>Ships to</dt><dd>United States</dd></div></dl></section>
<section class="lab-section"><h2>Lab reports for ${esc(item.name)}</h2>${own.length ? `<p>These reports describe samples a supplier sent for testing. They are not matched to a ${store} inventory lot.</p>${reportTable(own)}` : `<p>We have no lab report on file for ${esc(item.name)}. Email <a href="mailto:${support}">${support}</a> to ask what documentation is available for the lot in stock.</p>`}</section>`;
}
function labReports({reports}) {
  return `<section class="lab-intro"><h1>Lab reports</h1><p>${reports.length} supplier reports for the materials we sell. Each report covers the sample the laboratory received, not every vial with the same name. None are matched to a ${store} inventory lot yet.</p></section>
<section class="lab-band">${lookup('h2')}<p role="status" data-lot-status></p></section><section class="lab-section" data-reports><h2>All reports</h2>${reportTable(reports, true)}</section>
<section class="lab-section lab-split"><h2>How to read a report</h2><dl class="lab-facts"><div><dt>Lot</dt><dd>Match the lot on the report to the lot on your vial. If they differ, the report does not describe your vial.</dd></div><div><dt>Identity</dt><dd>Usually mass spectrometry. It checks that the measured mass fits the named material.</dd></div><div><dt>Purity</dt><dd>Usually HPLC area percent. It compares detected peaks. It does not measure sterility, endotoxin or the amount in the vial.</dd></div><div><dt>Laboratory</dt><dd>Check the report number with the laboratory that issued it, using the contact details on its own website.</dd></div></dl></section>`;
}
const field = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
function labAccounts() {
  return `<section class="lab-intro"><h1>Lab accounts</h1><p>Every order needs an approved account. We sell to US laboratories and businesses for laboratory research, and to nobody else.</p></section>
<section class="lab-section lab-split"><div><h2>Who can apply</h2><ul class="lab-list"><li>University and college laboratories</li><li>Contract research laboratories</li><li>Industry research and development teams</li><li>Clinical and diagnostic laboratories</li><li>Laboratory suppliers and other research businesses</li></ul></div>
<div><h2>What we decline</h2><ul class="lab-list"><li>Personal use, or use in or on people or animals</li><li>Buyers under 21</li><li>Clinics, spas, gyms or sellers supplying materials for human use</li><li>Delivery addresses outside the United States</li></ul></div></section>
<section class="lab-section lab-apply" id="apply" data-lab-account><h2>Apply</h2><div data-lab-state role="status"><p>Checking your account…</p></div><noscript><p>Turn on JavaScript to apply, or email ${support}.</p></noscript>
<form data-lab-form hidden><p>Signed in as <strong data-lab-email></strong></p>${field('Your name', 'name', 'autocomplete="name" required maxlength="120"')}${field('Your role', 'role', 'autocomplete="organization-title" required maxlength="120"')}${field('Organization', 'organization', 'autocomplete="organization" required maxlength="180"')}
<label>Organization type<select name="organization_type" required><option value="">Choose one</option>${TYPES.map(type => `<option>${esc(type)}</option>`).join('')}</select></label>
${field('Organization website (optional)', 'website', 'autocomplete="url" maxlength="200"')}${field('Laboratory or business address', 'address', 'autocomplete="street-address" required minlength="8" maxlength="300"')}
<label>What research are the materials for?<textarea name="research" rows="5" required minlength="30" maxlength="1500"></textarea></label>
<label class="lab-check"><input type="checkbox" name="adult" required><span>I am 21 or older and may order for this organization.</span></label>
<label class="lab-check"><input type="checkbox" name="laboratory_use" required><span>The materials will be used for laboratory research only, never in or on people or animals.</span></label>
<label class="lab-check"><input type="checkbox" name="no_resale_for_use" required><span>We will not resell or pass them on for human or animal use.</span></label>
<button class="lab-button">Send application</button><p role="alert" data-lab-error></p></form></section>`;
}
const questions = [
  ['Who can order?', 'Approved laboratories and businesses in the United States. Apply on the Lab Accounts page.'],
  ['Where do you ship?', 'United States addresses only.'],
  ['Are these products for human use?', 'No. Everything we sell is for laboratory research only, not for human or animal use. We do not give advice on human use, dosing or preparation.'],
  ['Do you have a report for my lot?', 'Search the lot number on the Lab Reports page. If it is not there, we have no published report for it. Email us the lot number and we will tell you what documentation exists.'],
  ['How do I track an order?', 'Use Track an order with your order number and checkout email, or sign in and open Orders.'],
  ['Can I return something?', 'Unopened products can be reviewed for a refund within 7 days of delivery. Report damaged or incorrect orders within 48 hours. See the refund policy.']
];
function supportPage() {
  return `<section class="lab-intro"><h1>Support</h1><p>Email <a href="mailto:${support}">${support}</a> or use the form. Include your order number or lot number if you have one.</p></section>
<section class="lab-section lab-split"><form class="lab-form" action="/api/customer-config?commerce_form=contact" method="post"><h2>Send a message</h2>${field('Your name', 'name', 'autocomplete="name" required maxlength="120"')}${field('Email', 'email', 'type="email" autocomplete="email" required maxlength="254"')}${field('Organization (optional)', 'organization', 'autocomplete="organization" maxlength="180"')}
<input type="hidden" name="country" value="United States"><label>Topic<select name="topic" required><option>Order help</option><option>Lab account</option><option>Lab report or lot</option><option>Product question</option><option>Privacy request</option></select></label>
<label>Message<textarea name="message" rows="6" required minlength="10" maxlength="3000"></textarea></label><label class="lab-trap" aria-hidden="true">Leave blank<input name="website" tabindex="-1" autocomplete="off"></label>
<label class="lab-check"><input type="checkbox" name="consent" required><span>${store} may use these details to answer me. See the <a href="/privacy-policy">privacy policy</a>.</span></label><button class="lab-button">Send message</button></form>
<div><h2>Common questions</h2>${questions.map(([question, answer]) => `<details class="lab-question"><summary>${question}</summary><p>${answer}</p></details>`).join('')}<p><a href="/track-order">Track an order</a></p></div></section>`;
}
function track() {
  return `<section class="lab-intro"><h1>Track an order</h1><p>Enter your order number and checkout email. We email the current status to that address.</p></section>
<section class="lab-section"><form class="lab-form" action="/api/customer-config?commerce_form=tracking" method="post">${field('Order number', 'order_number', 'autocomplete="off" required maxlength="80"')}${field('Checkout email', 'email', 'type="email" autocomplete="email" required maxlength="254"')}<button class="lab-button">Email my order status</button></form><p>Have an account? <a href="/account/orders">See your orders</a></p></section>`;
}
function shipping() {
  const rate = countryRates('US'), rows = [['Economy', rate.economy], ['Standard', rate.standard], ['Express', rate.express], ['Next day', rate.next_day]];
  return `<h1>Shipping policy</h1><p>Updated December 24, 2026</p><p>${store} ships to United States addresses only. An approved lab account is required to order.</p>
<h2>Rates</h2><table><thead><tr><th scope="col">Service</th><th scope="col">Price</th></tr></thead><tbody>${rows.map(([name, cents]) => `<tr><td>${name}</td><td>${money(cents / 100)}</td></tr>`).join('')}</tbody></table>
<p>Economy, standard and express shipping are free when eligible merchandise totals at least $100 after discounts. Checkout shows the final charge for your address before you pay. Next day means the business day after dispatch, where the carrier offers it.</p>
<h2>Dispatch and tracking</h2><p>Orders are prepared after payment is confirmed. After dispatch, tracking details are emailed to you and appear in your account when the carrier supplies them. Delivery times are estimates, not guarantees.</p>
<h2>Availability</h2><p>If we cannot fulfil an order, we will contact you to arrange a change or a refund. Ask us before ordering if you need temperature-controlled handling.</p>
<h2>Damaged or missing shipments</h2><p>Email <a href="mailto:${support}">${support}</a> with the order number, tracking number and photographs, within 48 hours of delivery where possible. See the <a href="/refund-policy">refund policy</a>.</p><p>For laboratory research only. Not for human or animal use.</p>`;
}
function checkoutTerms() {
  return `<h1>Checkout terms</h1><p>Updated December 24, 2026</p><p>These terms cover new orders. They sit alongside the <a href="/terms-and-conditions">terms and conditions</a> and the <a href="/research-use-policy">research use policy</a>.</p>
<h2>Who can order</h2><p>Only approved US lab accounts can place an order. We may ask for more information, hold an order, or cancel and refund it if we cannot confirm it is for laboratory research.</p>
<h2>Prices and payment</h2><p>Prices are in US dollars. Checkout shows the order total, including shipping and any tax, before you place the order. An order stays pending until payment is verified. The payment window is normally 24 hours. Do not pay an expired or cancelled order.</p>
<h2>Shipping</h2><p>We ship to US addresses only. Rates and the free-shipping threshold are in the <a href="/shipping-policy">shipping policy</a>.</p>
<h2>Cancellations and refunds</h2><p>You can cancel an unpaid order from your account. Refunds go back through the original payment route where the provider supports it. See the <a href="/refund-policy">refund policy</a>.</p>
<h2>Existing plans, memberships and balances</h2><p>Memberships, monthly plans, gift orders and partner sign-ups are closed to new customers. Plans and memberships already paid for continue under the terms recorded with that purchase, and you can manage or cancel them from your account. Existing store credit stays in your account and can be used at checkout. See the <a href="/membership-terms">membership terms</a> and <a href="/partner-terms">partner terms</a>.</p>
<h2>Questions</h2><p>Email <a href="mailto:${support}">${support}</a>.</p>`;
}
const notFound = () => `<section class="lab-intro"><h1>Page not found</h1><p>This page has moved or is no longer published.</p><p class="lab-actions"><a class="lab-button" href="/peptides">See all peptides</a><a class="lab-button lab-plain" href="/support">Contact support</a></p></section>`;
const bagPage = () => `<section class="lab-intro"><h1>Your bag</h1><p data-bag-status role="status">Opening your bag…</p><p class="lab-actions"><button class="lab-button" type="button" data-lab-bag-open>Open bag</button><a class="lab-button lab-plain" href="/peptides">Keep shopping</a></p><noscript><p>Turn on JavaScript to check out, or email ${support}.</p></noscript></section>`;

const productGraph = (item, path) => [{'@type': 'ProductGroup', '@id': origin + path + '#product', name: item.name, description: item.description, url: origin + path, productGroupID: item.id,
  image: origin + item.variants[0].image, brand: {'@type': 'Brand', name: store}, variesBy: 'https://schema.org/size',
  audience: {'@type': 'BusinessAudience', name: 'Approved US laboratories and businesses'},
  hasVariant: item.variants.map(variant => ({'@type': 'Product', name: item.name + ' ' + variant.sizeLabel, sku: variant.id + '-' + variant.sizeLabel.replace(/\s+/g, '').toLowerCase(), size: variant.sizeLabel, image: origin + variant.image,
    description: item.description + ' For laboratory research only.', offers: {'@type': 'Offer', url: origin + path, price: variant.priceUSD.toFixed(2), priceCurrency: 'USD', seller: {'@id': organization['@id']},
      eligibleRegion: {'@type': 'Country', name: 'US'}, eligibleCustomerType: 'http://purl.org/goodrelations/v1#Business'}}))}, crumbs(path, item.name, ['Peptides', '/peptides'])];

function build({products, reports, assets}) {
  const data = {products, reports};
  const pages = [
    {path: '/', title: 'Research Peptides for US Laboratories | ' + store, description: `${products.length} research peptides and lab solutions in single vials, with published prices and supplier lab reports. For approved US laboratories. Research use only.`, body: home(data)},
    {path: '/peptides', title: 'Research Peptides: Sizes and Prices', description: `All ${products.length} research materials with vial sizes and US prices, including BPC-157, GHK-Cu, TB-500, NAD+, semaglutide and tirzepatide. Laboratory use only.`, body: peptides(data),
      graph: [crumbs('/peptides', 'Peptides'), {'@type': 'ItemList', itemListElement: products.map((item, index) => ({'@type': 'ListItem', position: index + 1, name: item.name, url: origin + '/product/' + item.id}))}]},
    ...products.map(item => {
      const path = '/product/' + item.id, sizes = item.variants.map(variant => variant.sizeLabel);
      return {path, title: `${item.name} for Laboratory Research, ${list(sizes)}`.length > 52 ? `${item.name} for Laboratory Research` : `${item.name} for Laboratory Research, ${list(sizes)}`,
        description: `${item.name} in ${list(sizes)}. ${from(item)}. Material identity and supplier lab reports. Approved US lab accounts only. Not for human use.`, body: product(item, reports), image: item.variants[0].image, graph: productGraph(item, path)};
    }),
    {path: '/lab-reports', title: 'Lab Reports and Lot Lookup', description: `Search ${reports.length} supplier lab reports by lot or report number. See the laboratory, sample size, lot and date for each one.`, body: labReports(data), graph: [crumbs('/lab-reports', 'Lab Reports')]},
    {path: '/lab-accounts', title: 'Apply for a Lab Account', description: store + ' sells to approved US laboratories and businesses. See who qualifies, what we decline and how to apply.', body: labAccounts(), graph: [crumbs('/lab-accounts', 'Lab Accounts')]},
    {path: '/support', title: 'Support', description: `Contact ${store} about an order, a lab account, a lot number or a lab report, and read answers to common questions.`, body: supportPage(),
      graph: [crumbs('/support', 'Support'), {'@type': 'FAQPage', mainEntity: questions.map(([name, text]) => ({'@type': 'Question', name, acceptedAnswer: {'@type': 'Answer', text}}))}]},
    {path: '/shipping-policy', title: 'Shipping Policy', description: 'US shipping rates, the free-shipping threshold, dispatch, tracking and what to do about a damaged or missing order.', body: `<div class="lab-prose">${shipping()}</div>`},
    {path: '/commercial-terms', title: 'Checkout Terms', description: 'Who can order, prices, payment, cancellations, refunds and how existing plans and balances are handled.', body: `<div class="lab-prose">${checkoutTerms()}</div>`},
    {path: '/track-order', title: 'Track an Order', description: `Request the current status of a ${store} order by email.`, body: track(), index: false},
    {path: '/checkout', title: 'Your Bag', description: 'Review your bag and check out.', body: bagPage(), index: false},
    {path: '/404', title: 'Page Not Found', description: 'This page is no longer published.', body: notFound(), index: false}
  ];
  return pages.map(page => ({path: page.path, index: page.index !== false, html: document({...page, assets})}));
}
module.exports = {build, document, origin, support, navigation};
