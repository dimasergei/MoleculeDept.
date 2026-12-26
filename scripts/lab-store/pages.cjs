'use strict';

const {navigation, header, footer, company, postal, operator} = require('../../lib/lab-shell.cjs');
const {TYPES} = require('../../lib/lab-accounts');
const {googleSiteVerification, bingSiteVerification} = require('../../lib/public-site-facts.json');
const {support} = require('../../config/brand.json');
const {config: {monthly, volume}} = require('../../lib/savings');
const {store, origin, esc, list, id, crumbs, table, tidy, once} = require('./html.cjs');
const partner = require('../../config/conversion.json').partner;
const {affiliateMinimum} = require('../../lib/order-thresholds');
const {changed} = require('./dates.cjs');
const {guides, referencePages, figures} = require('./reference.cjs');
const {productPage} = require('./product.cjs');
const {comparisons, compared} = require('./compare.cjs');
const trustpilot = require('../../lib/trustpilot');
const {money, shipping, percent, isNamed, code, from, perMg, sizes, vial, card, lookup, guideList, answerGrid, reportFile, reportTable, volumeText, savingsText} = require('./parts.cjs');

const ld = graph => `<script type="application/ld+json">${JSON.stringify({'@context': 'https://schema.org', '@graph': graph}).replace(/</g, '\\u003c')}</script>`;
const organization = {'@type': 'Organization', '@id': origin + '/#organization', name: store, legalName: company.legalName, url: origin + '/', email: support,
  logo: origin + '/assets/lab-store/icon-512.png', areaServed: {'@type': 'Country', name: 'United States'},
  address: {'@type': 'PostalAddress', streetAddress: company.street, addressLocality: company.city, addressRegion: company.region, postalCode: company.postalCode, addressCountry: company.country},
  description: 'US supplier of research peptides and laboratory solutions in vials, for approved laboratories and businesses.',
  contactPoint: {'@type': 'ContactPoint', contactType: 'customer support', email: support, url: origin + '/support'}};
const website = {'@type': 'WebSite', '@id': origin + '/#website', name: store, url: origin + '/', publisher: {'@id': organization['@id']}};
// Fetch a page when a visitor points at its link, so it opens at once. Never an account, a payment or an API address.
const ahead = `<script type="speculationrules">${JSON.stringify({prefetch: [{where: {and: [{href_matches: '/*'}, {not: {href_matches: ['/api/*', '/account*', '/pay*', '/checkout*', '/subscriptions*', '/*.*']}}]}, eagerness: 'moderate'}]})}</script>`;

// The menu marks the page that is open, or the part of the store it belongs to.
function marked(path) {
  const parent = path.startsWith('/product/') ? '/peptides' : path.startsWith('/reference/') ? '/reference' : '';
  return header.replaceAll(`href="${parent || path}"`, `href="${parent || path}" aria-current="${parent ? 'true' : 'page'}"`);
}
function document({path, title, description, body, graph = [], image = '/assets/lab-store/share.png', index = true, kind = 'website', type = 'WebPage', script, assets}) {
  description = once(description); body = once(body);
  const url = origin + path, full = path === '/' ? title : title + ' | ' + store, date = index ? changed(path, title + description + body) : '';
  const page = {'@type': type, '@id': url + '#webpage', url, name: full, description, dateModified: date, inLanguage: 'en-US', isPartOf: {'@id': website['@id']}, publisher: {'@id': organization['@id']}};
  const owner = path === '/' ? `<meta name="google-site-verification" content="${googleSiteVerification}"><meta name="msvalidate.01" content="${bingSiteVerification}">` : '';
  return `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(description)}">${index ? '' : '<meta name="robots" content="noindex,follow">'}${owner}
<link rel="canonical" href="${url}">${index ? `<link rel="alternate" type="text/markdown" href="${path === '/' ? '/index.md' : path + '.md'}" title="Plain text copy">` : ''}<meta property="og:type" content="${kind}"><meta property="og:site_name" content="${store}"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${origin + image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(full)}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffd21f">${assets.head}${script && assets[script] || ''}${index ? ahead : ''}
${index ? ld([organization, website, page, ...graph]) : ''}</head>
<body class="lab"><a class="lab-skip" href="#main">Skip to content</a>${marked(path)}<main id="main">${tidy(body)}</main>${footer}</body></html>`;
}

// Long text: the title and its first line in the yellow band, then one column with a list of its headings beside it.
function prose(html) {
  const [, head, rest] = /^([\s\S]*?<\/h1><p>[\s\S]*?<\/p>)([\s\S]*)$/.exec(html), headings = [];
  const text = rest.replace(/<h2(?: id="([^"]+)")?>([\s\S]*?)<\/h2>/g, (whole, own, heading) => {const anchor = own || id(heading); headings.push(`<li><a href="#${anchor}">${heading}</a></li>`); return `<h2 id="${anchor}">${heading}</h2>`;});
  return `<section class="lab-intro">${head}</section><div class="lab-section lab-read lab-policy"><nav class="lab-contents" aria-label="On this page"><h2>On this page</h2><ul>${headings.join('')}</ul></nav><div class="lab-prose">${text}</div></div>`;
}
// The catalog as a filing index: every material on one line, in label order.
const index = products => `<ul class="lab-index" data-index>${[...products].sort((a, b) => a.number - b.number).map(item => `<li><a href="/product/${item.id}" data-image="${item.variants[0].image}">
<span class="lab-index-number">${String(item.number).padStart(2, '0')}</span><img src="${item.variants[0].image.replace('.webp', '-s.webp')}" alt="" width="160" height="320" loading="lazy"><span class="lab-index-name">${esc(item.name)}</span><span class="lab-index-code">${isNamed(item) ? 'Thymosin beta-4 fragment' : code(item)}</span><span class="lab-index-price">${from(item)}</span></a></li>`).join('')}</ul>`;
const steps = `<ol class="lab-steps"><li><h3>Fill in one form</h3><p>Your work email, your organization and the research the materials are for. You do not need a login first.</p></li><li><h3>Get approved</h3><p>An answer that describes laboratory work is approved as soon as you send the form. A person reads any other first.</p></li><li><h3>Open the email</h3><p>Choose a password from the link we send. Once you are approved, you can order right away.</p></li></ol>`;

// What people ask before they buy peptides from any store, answered for this one.
const buying = ({products, reports}) => [
  ['Who runs this store?', `${company.legalName}, a ${company.regionName} company, at ${postal}. Email <a href="mailto:${support}">${support}</a>. The <a href="/about">about page</a> says what we sell and how we check it.`],
  ['Where can a laboratory buy peptides online?', `From a supplier that names its company, shows its prices and publishes lab reports. ${store} sells ${products.length} research materials to approved US laboratories, from ${money(Math.min(...products.flatMap(item => item.variants.map(variant => variant.priceUSD))))} a vial. See <a href="/reference/where-to-buy-research-peptides">where to buy research peptides</a> and our list of <a href="/reference/peptide-companies">US peptide companies</a>.`],
  ['How much do research peptides cost?', 'It depends on the length of the peptide and the size of the vial. Our <a href="/reference/peptide-prices">peptide price table</a> lists the cost per milligram for everything we sell, and for two peptides at other stores.'],
  ['Are the peptides tested?', `We publish ${reports.length} reports from named laboratories, weak results included. They describe supplier samples and are not matched to our own lots yet. Our guide shows <a href="/reference/peptide-coa">how to check a report</a> with the laboratory.`],
  ['Is it legal to buy research peptides?', 'A laboratory can buy them as research chemicals. Selling them for use in people is a different matter, and we do not. See <a href="/reference/are-peptides-legal">what US law says about peptides</a>.'],
  ['How do I order?', `Apply for a <a href="/lab-accounts">lab account</a>, and you are approved as soon as a complete form is sent. Pay by card, Apple Pay or Google Pay. US shipping is ${shipping.price}, and free from ${shipping.freeFrom}.`],
  ['Which discount can I use?', 'Volume prices apply by themselves, monthly orders cost less, and a first order can use an affiliate’s code. All of them are on the <a href="/discounts">discounts page</a>, and larger orders are on the <a href="/reference/wholesale-peptides">wholesale page</a>.']
];
function home({products, reports}) {
  const get = id => products.find(product => product.id === id), front = get('bpc-157'), covered = new Set(reports.map(report => report.product)).size;
  return `<section class="lab-hero"><div class="lab-hero-text"><h1>Research peptides, filed by sequence.</h1>
<p>${products.length} materials in single vials for US laboratories, each labelled with what it is.</p>
<p class="lab-actions"><a class="lab-button" href="/peptides">Shop peptides</a><a class="lab-button lab-plain" href="/lab-accounts">Apply for a lab account</a></p></div>
<div class="lab-trio">${vial(get('retatrutide'), {attrs: ' class="lab-back"', width: '(max-width:860px) 55vw,310px'})}${vial(get('ghk-cu'), {attrs: ' class="lab-side"', width: '(max-width:860px) 55vw,310px'})}${vial(front, {variant: front.variants.at(-1), attrs: ' class="lab-front" fetchpriority="high"'})}</div></section>
<section class="lab-band">${lookup('h2')}</section>
<section class="lab-section lab-catalog"><div class="lab-catalog-list"><div class="lab-heading"><h2>The whole catalog</h2><a href="/peptides">See the vials</a></div><p>Save ${volumeText} vials of one peptide, or ${percent(monthly.bps)} on any monthly order.</p>${index(products)}</div>
<div class="lab-preview" aria-hidden="true"><img data-preview src="${front.variants[0].image}" alt="" width="600" height="1200" loading="lazy"></div></section>
<section class="lab-section lab-proof"><h2>${reports.length} lab reports, all public.</h2><div><p>Each names the testing laboratory, the sample and the date, and most name the lot. They cover ${covered} of our ${products.length} products.</p>
<p>They describe samples a supplier sent for testing. None are matched to a ${store} inventory lot yet, so ask support which lot is in stock before you order.</p><p><a class="lab-button" href="/lab-reports">Browse lab reports</a></p></div></section>
<section class="lab-section"><div class="lab-heading"><h2>Check the chemistry.</h2><a href="/reference">All reference pages</a></div>
${guideList([{path: '/reference', heading: 'Every material in one table', card: 'CAS number, formula, mass and sequence.'}, ...['what-is-a-peptide', 'peptide-prices', 'peptide-calculator'].map(name => guides.find(guide => guide.path === '/reference/' + name))])}</section>
<section class="lab-section"><div class="lab-heading"><h2>Buying research peptides online</h2><a href="/is-molecule-dept-legit">Check us first</a></div>${answerGrid(buying({products, reports}))}</section>
${trustpilot.widget()}<section class="lab-section lab-soft lab-join"><div class="lab-heading"><h2>Orders are for approved labs only.</h2><a class="lab-button" href="/lab-accounts">Apply for a lab account</a></div>${steps}</section>`;
}
function peptides({products}) {
  return `<section class="lab-intro"><h1>Research peptide vials</h1><p>${products.length} materials, sold by the vial. Save ${volumeText} vials of one peptide, or ${percent(monthly.bps)} when you order monthly. You need an approved <a href="/lab-accounts">lab account</a> to order.</p></section>
${[...new Set(products.map(product => product.shelf))].map(shelf => `<section class="lab-section">${shelf === 'Peptides' ? '<h2 class="lab-sr">Peptide vials</h2>' : `<h2>${shelf}</h2>`}<ul class="${shelf === 'Peptides' ? 'lab-grid' : 'lab-wide'}">${products.filter(product => product.shelf === shelf).map((product, index) => card(product, index < 4 && shelf === 'Peptides', shelf !== 'Peptides')).join('')}</ul></section>`).join('')}
<section class="lab-section lab-soft"><h2>Questions about peptide vials</h2>${answerGrid(vialQuestions)}</section>`;
}
const vialQuestions = [
  ['What is in a peptide vial?', 'Freeze-dried peptide: a powder, a thin film or a light cake. A few milligrams is very little material, so a vial can look almost empty. See <a href="/reference/lyophilized-peptides">what lyophilized peptides are</a>.'],
  ['How do I check what I am buying?', 'Every product page gives the CAS number, formula and mass from a named source, and any supplier lab reports we have. None are matched to our own lots yet, so ask us which lot is in stock. See <a href="/reference/peptide-coa">how to read a peptide COA</a>.'],
  ['Which size should I order?', 'The amount your work uses soon after the vial is opened. Dry peptide keeps far longer than a solution, so several small vials can serve a long project better than one large one. See <a href="/reference/peptide-storage">how to store peptides</a>.'],
  ['Who can order research peptides here?', `US laboratories and businesses with an approved <a href="/lab-accounts">lab account</a>, for laboratory research only. Shipping is ${shipping.price}, and free when your products come to ${shipping.freeFrom} or more after discounts.`]
];
function labReports({products, reports}) {
  const covered = products.filter(product => reports.some(report => report.product === product.id)), missing = products.filter(product => !covered.includes(product)), data = figures(reports);
  return `<section class="lab-intro"><h1>Peptide lab reports</h1><p>${reports.length} supplier COAs for the materials we sell, each with a link to the original. HPLC purity runs from ${data.low.toFixed(1)}% to ${data.high.toFixed(2)}%. The amount found runs from ${Math.round(data.least.share * 100)}% to ${Math.round(data.most.share * 100)}% of the label, so read both.</p></section>
<section class="lab-band">${lookup('h2')}<p role="status" data-lot-status></p></section>
<section class="lab-section" data-reports><div class="lab-heading"><h2>All reports</h2><a href="${reportFile}" download>Download as CSV</a></div><p>Each report covers the sample a laboratory received, not every vial with the same name. None are matched to a ${store} inventory lot yet.</p>
<nav class="lab-chips" aria-label="Reports by product"><a href="/lab-reports" data-only="" aria-current="true">All <span>${reports.length}</span></a>${covered.map(product => `<a href="/product/${product.id}#reports" data-only="${product.id}">${esc(product.name)} <span>${reports.filter(report => report.product === product.id).length}</span></a>`).join('')}</nav>
${reportTable(reports, true)}<p class="lab-more" hidden data-more><button class="lab-button lab-plain" type="button">Show all ${reports.length} reports</button></p>
<p class="lab-fine">No report on file yet for ${list(missing.map(product => esc(product.name)))}. You may quote these figures with a link to this page.</p></section>
<section class="lab-section lab-split lab-soft"><div><h2>How to read a report</h2><p><a href="/reference/peptide-coa">Read the full guide</a></p></div><dl class="lab-facts lab-long"><div><dt>Lot</dt><dd>Match the lot on the report to the lot on your vial. If they differ, the report does not describe your vial.</dd></div><div><dt>Identity</dt><dd>Usually mass spectrometry. It checks that the measured mass fits the named material.</dd></div><div><dt>Purity</dt><dd>Usually HPLC area percent. It compares detected peaks. It does not measure sterility, endotoxin or the amount in the vial.</dd></div><div><dt>Amount found</dt><dd>The milligrams the laboratory measured in the vial it received. Two figures mean two vials.</dd></div><div><dt>Laboratory</dt><dd>Check the report number with the laboratory that issued it, using the contact details on its own website.</dd></div></dl></section>`;
}
const reportRows = reports => [['Product', 'Labelled size', 'HPLC purity (%)', 'Amount found (mg)', 'Laboratory', 'Lot', 'Report', 'Report date', 'Original'],
  ...reports.map(report => [report.name, report.size, report.purity.join('; '), report.content.join('; '), report.lab, report.lot || '', report.report || '', report.date, report.url])]
  .map(row => row.map(value => /[",\n]/.test(value) ? `"${String(value).replaceAll('"', '""')}"` : value).join(',')).join('\r\n') + '\r\n';
function about({products, reports}) {
  return prose(`<h1>About ${store}</h1><p>${store} sells research peptides and laboratory solutions in vials to approved laboratories and businesses in the United States. Nothing we sell is for human or animal use.</p>
<h2>What we sell</h2><p>${products.length} materials, listed on one page with every size and price. Each label carries a catalog number, the name, the size and, where it fits, the sequence or formula, so you can check what a vial is without opening a website. <a href="/peptides">See the catalog</a>.</p>
<h2>Who can buy</h2><p>Approved lab accounts only. An application that describes laboratory work is approved on the spot, and a person reads one that describes use on a person or names no laboratory work. We look at new accounts afterwards and close any that break our rules. We decline personal use, and clinics, spas, gyms or sellers who supply materials for human use. <a href="/lab-accounts">See who qualifies</a>.</p>
<h2>How we check what we publish</h2><p>CAS numbers, formulas and sequences are read from a published source, and every product page names it. Masses are calculated from the formula. If you find a mistake, tell us and we correct the page, as our <a href="/corrections-policy">corrections policy</a> explains.</p>
<h2>What our lab reports show</h2><p>We publish ${reports.length} supplier reports, including the ones where the amount found is far from the label. They describe samples a supplier sent for testing. None are matched to a ${store} inventory lot yet, and we say so beside each table. <a href="/lab-reports">Browse the reports</a>.</p>
<h2>Facts at a glance</h2>${table('Facts about ' + store, ['Question', 'Answer'], [['What it sells', `${products.length} research materials in vials, from $${Math.min(...products.flatMap(item => item.variants.map(row => row.priceUSD))).toFixed(2)}`], ['Who can order', 'Approved US laboratories and businesses, 21 or older'], ['Ships to', 'United States addresses only'], ['Shipping', `${shipping.price}, or free from ${shipping.freeFrom}`], ['Payment', 'Card, Apple Pay or Google Pay'],
  ['Volume discount', volumeText + ' vials of one product'], ['Published lab reports', `${reports.length} supplier reports, not matched to our own lots yet`], ['Use', 'Laboratory research only'], ['Operated by', `${company.legalName}, ${postal}`], ['Contact', support]])}
${compared()}
<h2>Who runs this store</h2><p>${operator}, a ${company.regionName} limited liability company. Letters reach us at ${postal}, though email is faster. Products come back to the warehouse that packed them, so ask for a return address before you send one.</p>
<p>New here? See <a href="/is-molecule-dept-legit">what you can check about us</a> before you order.</p>
<h2>Contact</h2><p>Email <a href="mailto:${support}">${support}</a> or use the <a href="/support">contact form</a>.</p>`);
}
const rate = percent(partner.first_order_bps), later = percent(partner.repeat_order_bps), minimum = '$' + partner.minimum_payout_cents / 100;
const affiliateQuestions = [
  ['Do I need a lab account to join?', 'No. You need a login with a verified email, and you must be 21 or older. The people you send need an approved <a href="/lab-accounts">lab account</a> before they can order.'],
  ['Who should I send?', 'People who buy for a laboratory: principal investigators, lab managers, contract research teams and resellers of laboratory supplies. We decline personal use, so an audience that buys for itself will not earn you commission.'],
  ['How fast can I start?', 'Right away. There is no waiting list and no minimum audience. Accept the terms, choose a code, and your link and code work at once. You can have up to three codes, one for each place you post.'],
  ['When does an order count?', `When a new customer opens your link and places a first order within ${partner.cookie_days} days, or enters your code at checkout. Every later order from that customer counts too.`],
  ['How do I get paid?', `Once a month, by US bank deposit or USDC on Polygon. Commission from a delivered order is ready on the first of the next month, and we pay balances of ${minimum} or more.`],
  ['What may I say?', 'What our pages say: names, sizes, CAS numbers, prices and what a lab report shows. Never suggest use in people or animals, and never call a supplier report a test of our own stock.'],
  ['Do I have to say I earn a commission?', 'Yes. US rules require a clear statement next to every link or code you post. “I earn a commission if you order through this link” is enough.']
];
// Plain arithmetic on the published rates. It is an example, never a forecast.
const usd = value => '$' + value.toLocaleString('en-US');
const example = {first: 5, firstTotal: 300, repeat: 10, repeatTotal: 150};
const share = (count, total, bps) => count * total * bps / 10000;
const earned = {first: share(example.first, example.firstTotal, partner.first_order_bps), repeat: share(example.repeat, example.repeatTotal, partner.repeat_order_bps)};
function affiliates({products}) {
  return `<section class="lab-intro"><h1>Affiliate program</h1><p>Send laboratories to ${store} and earn ${rate} of a customer’s first order and ${later} of every order after that. Your customers get ${percent(partner.customer_discount_bps)} off the first one.</p>
<p class="lab-actions"><a class="lab-button" href="/account/partner">Join free</a><a class="lab-button lab-plain" href="/partner-terms">Read the partner terms</a></p></section>
<section class="lab-section"><h2 class="lab-sr">How it works</h2><ol class="lab-steps"><li><h3>Get your link</h3><p>Sign in, accept the terms and choose a code. It works right away.</p></li><li><h3>Share it</h3><p>Link to any product, lab report or reference page, and say that you earn a commission.</p></li><li><h3>Get paid monthly</h3><p>Your partner account shows visits, orders, commission and payouts.</p></li></ol></section>
<section class="lab-section lab-split lab-soft"><div><h2>The numbers</h2></div><dl class="lab-facts lab-long"><div><dt>Your commission</dt><dd>${rate} of a first order and ${later} of every later one, on the product total after discounts. Shipping, tax and store credit do not count.</dd></div>
<div><dt>Customer discount</dt><dd>${percent(partner.customer_discount_bps)} off a first order of $${affiliateMinimum / 100} or more after the discount. It cannot be added to volume or monthly prices. Those orders still earn you commission.</dd></div>
<div><dt>Link lasts</dt><dd>${partner.cookie_days} days</dd></div><div><dt>Payout</dt><dd>Monthly, from ${minimum}</dd></div><div><dt>Refunds</dt><dd>A refunded or cancelled order takes its commission back.</dd></div></dl></section>
<section class="lab-section"><h2>A worked example</h2>${table('How commission adds up', ['Orders in one month', 'Product total each', 'Your rate', 'You earn'], [[`${example.first} first orders`, usd(example.firstTotal), rate, usd(earned.first)], [`${example.repeat} later orders`, usd(example.repeatTotal), later, usd(earned.repeat)], ['Together', '', '', usd(earned.first + earned.repeat)]])}<p class="lab-fine">Made-up orders that show the math. It is not a forecast, and we do not promise earnings. Product totals are after discounts, without shipping and tax.</p></section>
<section class="lab-section"><h2>Pages worth linking to</h2><p>A product page earns. Send a reader there once they know what they want, and use a guide to get them there.</p>${guideList([
  {path: '/peptides', heading: 'Every peptide vial', card: `All ${products.length} materials, with sizes, prices and the lab reports behind them.`},
  ...products.slice(0, 3).map(item => ({path: '/product/' + item.id, heading: item.name, card: `${sizes(item)}. ${from(item)}${perMg(item) ? ', ' + perMg(item) : ''}.`})),
  {path: '/reference/peptide-calculator', heading: 'Peptide calculator', card: 'Free to use, with no login.'}, {path: '/reference/peptide-coa', heading: 'How to read a peptide COA', card: 'What each line on a lab report means.'}, {path: '/lab-reports', heading: 'Lab reports', card: 'Purity, amount found, laboratory and lot.'}, {path: '/peptides', heading: 'All peptides', card: 'Every size and price on one page.'}])}</section>
<section class="lab-section lab-soft"><h2>Questions about the program</h2>${answerGrid(affiliateQuestions)}</section>`;
}
// People search for a code and for "is it legit" before a first order. These two pages
// answer with what is true today, gaps included, and change with the data behind them.
function discounts() {
  const customer = percent(partner.customer_discount_bps);
  return prose(`<h1>Discounts and coupon codes</h1><p>${store} has four ways to pay less: ${customer} off a first order with an affiliate’s code, up to ${percent(volume.at(-1).bps)} off for volume, ${percent(monthly.bps)} off monthly orders, and free US shipping from ${shipping.freeFrom}.</p>
<h2>All current discounts</h2>${table('Current discounts at ' + store, ['Discount', 'You save', 'How to get it'], [
  ['First order', customer, `Open an affiliate’s link or enter their code at checkout. The order must come to $${affiliateMinimum / 100} or more after the discount`],
  ...volume.map(tier => [`${tier.units} or more of one product`, percent(tier.bps), 'Automatic in your bag. Sizes count together']),
  ['Monthly order', percent(monthly.bps), 'Choose “Every month” on a product. Skip or cancel anytime'], ['Shipping', `${shipping.price} saved`, `Free on orders of ${shipping.freeFrom} or more`]])}
<h2>Where do I find a coupon code?</h2><p>From an affiliate. We do not publish a store-wide code, so a code that belongs to nobody will not work. Anyone who shares one earns a commission and has to say so.</p>
<h2>Can I combine discounts?</h2><p>No. The ${customer} code cannot be added to volume or monthly prices. Between volume and monthly, the lower price applies by itself. Free shipping works with all of them.</p>
<h2>Which one saves the most?</h2><p>On a first order of one or two vials, use a code if the order reaches $${affiliateMinimum / 100} after the discount. From ${volume.at(-1).units} vials of one product, the volume price is ${percent(volume.at(-1).bps)} off every time and needs no code. If you order the same materials each month, choose monthly.</p>
<h2>Want a code of your own?</h2><p>Join the <a href="/affiliates">affiliate program</a>. It is free, and your code works right away.</p>`);
}
function legit({products, reports}) {
  const checked = figures(reports);
  return prose(`<h1>Is ${store} legit?</h1><p>${store} is a real store run by ${company.legalName}, a registered ${company.regionName} company, and it sells to approved US laboratories only. It is also new, and its lab reports are not yet matched to its own lots. This page shows what you can check for yourself and what is still missing.</p>
<h2>What you can check today</h2>${table('Facts you can check about ' + store, ['Question', 'Answer', 'Where to check'], [
  ['Who runs it?', `${company.legalName}, ${postal}`, '<a href="/about">About the store</a>'],
  ['Are prices public?', 'Yes, every size, without a login', '<a href="/peptides">Price list</a>'],
  ['Are there lab reports?', `Yes, ${reports.length} supplier reports, each naming its laboratory`, '<a href="/lab-reports">Lab reports</a>'],
  ['Are poor results shown?', `Yes. ${checked.wide} reports are more than 10% from the label`, '<a href="/reference/peptide-purity">Purity and amount found</a>'],
  ['How do you pay?', 'Card, Apple Pay or Google Pay, handled by Stripe', '<a href="/commercial-terms">Checkout terms</a>'],
  ['Can you return an order?', 'Unopened items, within 7 days of delivery', '<a href="/refund-policy">Refund policy</a>'],
  ['Can you reach a person?', `Yes, at ${support}`, '<a href="/support">Support</a>']])}
<h2>What is still missing</h2><ul><li><strong>Reports for our own lots.</strong> The reports describe samples that suppliers sent for testing. None is matched to a vial we ship yet.</li><li><strong>A long record.</strong> The store took its current name in December 2026.</li><li><strong>Outside reviews.</strong> There are not enough yet to judge us by. We do not write our own or pay for them.</li></ul>
<h2>Who can order?</h2><p>Approved US laboratories and businesses, 21 or older. We decline personal use. Nothing here is for human or animal use, and we give no advice on it. <a href="/lab-accounts">See who qualifies</a>.</p>
<h2>How do I check any peptide store?</h2><p>Look for a named company, reports you can confirm with the laboratory, a lot number that matches the vial, and a payment method that lets you dispute a charge. Our <a href="/reference/choose-peptide-supplier">supplier checklist</a> has nine checks, with our own answers beside each.</p>`);
}
const field = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
function labAccounts() {
  return `<section class="lab-intro"><h1>Lab accounts</h1><p>Every order needs an approved account. We sell to US laboratories and businesses for laboratory research, and to nobody else.</p><p class="lab-actions"><a class="lab-button" href="#apply">Apply now</a></p></section>
<section class="lab-section"><h2 class="lab-sr">How it works</h2>${steps}</section>
<section class="lab-section lab-split lab-even"><div><h2>Who can apply</h2><ul class="lab-list"><li>University and college laboratories</li><li>Contract research laboratories</li><li>Industry research and development teams</li><li>Clinical and diagnostic laboratories</li><li>Laboratory suppliers and other research businesses</li></ul></div>
<div><h2>What we decline</h2><ul class="lab-list"><li>Personal use, or use in or on people or animals</li><li>Buyers under 21</li><li>Clinics, spas, gyms or sellers supplying materials for human use</li><li>Delivery addresses outside the United States</li></ul></div></section>
<section class="lab-section lab-split lab-apply" id="apply" data-lab-account><div><h2>Apply</h2><p>It takes one form. We look at new accounts afterwards, and we close any that break the rules above.</p><p>We use your answers only to decide on your account, as the <a href="/privacy-policy">privacy policy</a> explains.</p></div><div><div data-lab-state role="status"><p>Checking your account…</p></div><noscript><p>Turn on JavaScript to apply, or email ${support}.</p></noscript>
<form data-lab-form hidden><p data-lab-known hidden>Signed in as <strong data-lab-email></strong></p><div data-lab-new><p>Already have a login? <a href="/account/login?returnTo=%2Flab-accounts">Sign in</a></p>${field('Work email', 'email', 'type="email" autocomplete="email" required maxlength="254"')}<label class="lab-trap" aria-hidden="true">Leave blank<input name="fax" tabindex="-1" autocomplete="off"></label></div>${field('Your name', 'name', 'autocomplete="name" required maxlength="120"')}${field('Your role', 'role', 'autocomplete="organization-title" required maxlength="120"')}${field('Organization', 'organization', 'autocomplete="organization" required maxlength="180"')}
<label>Organization type<select name="organization_type" required><option value="">Choose one</option>${TYPES.map(type => `<option>${esc(type)}</option>`).join('')}</select></label>
${field('Organization website (optional)', 'website', 'autocomplete="url" maxlength="200"')}${field('Laboratory or business address, with state and ZIP code', 'address', 'autocomplete="street-address" required minlength="8" maxlength="300"')}
<label>What research are the materials for?<textarea name="research" rows="5" required minlength="30" maxlength="1500" aria-describedby="research-help"></textarea></label>
<p class="lab-hint" id="research-help">An answer that describes laboratory work is approved on the spot, and a person reads one that describes use on a person or names no laboratory work.</p>
<label class="lab-check"><input type="checkbox" name="adult" required><span>I am 21 or older and may order for this organization.</span></label>
<label class="lab-check"><input type="checkbox" name="laboratory_use" required><span>The materials will be used for laboratory research only, never in or on people or animals.</span></label>
<label class="lab-check"><input type="checkbox" name="no_resale_for_use" required><span>We will not resell or pass them on for human or animal use.</span></label>
<button class="lab-button">Send application</button><p role="alert" data-lab-error></p></form></div></section>`;
}
const questions = [
  ['Who can order?', 'Approved laboratories and businesses in the United States. Apply on the Lab Accounts page.'],
  ['Where do you ship?', `United States addresses only. Shipping is ${shipping.price}, and free when your order comes to ${shipping.freeFrom} or more after discounts.`],
  ['Do you give volume discounts?', `Yes, automatically. You save ${volumeText} of the same product, and you can mix sizes. Email us for a quote on more than 100.`],
  ['How do monthly orders work?', `Choose “Every month” on a product or in your bag to save ${percent(monthly.bps)}. We send the same order each month and charge your saved payment method. We email you ${monthly.reminder_days} days before every charge, and you can skip or cancel anytime in your account.`],
  ['Are these products for human use?', 'No. Everything we sell is for laboratory research only, not for human or animal use. We do not give advice on human use, dosing or preparation.'],
  ['Do you have a report for my lot?', 'Search the lot number on the Lab Reports page. If it is not there, we have no published report for it. Email us the lot number and we will tell you what documentation exists.'],
  ['How do I track an order?', 'Use Track an order with your order number and checkout email, or sign in and open your account.'],
  ['Can I return something?', 'Unopened products can be reviewed for a refund within 7 days of delivery. Report damaged or incorrect orders within 48 hours. Ask before you send anything back: we give you the return address when we approve a return, because it depends on the warehouse that packed your order. See the refund policy.']
];
function supportPage() {
  return `<section class="lab-intro"><h1>Support</h1><p>Email <a href="mailto:${support}">${support}</a> or use the form. Include your order number or lot number if you have one.</p>
<p>${operator}. Letters: ${postal}. That address is not for returns: we send you one when we approve a return.</p></section>
<section class="lab-section lab-split"><form class="lab-form" action="/api/customer-config?commerce_form=contact" method="post"><h2>Send a message</h2>${field('Your name', 'name', 'autocomplete="name" required maxlength="120"')}${field('Email', 'email', 'type="email" autocomplete="email" required maxlength="254"')}${field('Organization (optional)', 'organization', 'autocomplete="organization" maxlength="180"')}
<input type="hidden" name="country" value="United States"><label>Topic<select name="topic" required><option>Order help</option><option>Lab account</option><option>Lab report or lot</option><option>Product question</option><option>Privacy request</option></select></label>
<label>Message<textarea name="message" rows="6" required minlength="10" maxlength="3000"></textarea></label><label class="lab-trap" aria-hidden="true">Leave blank<input name="website" tabindex="-1" autocomplete="off"></label>
<label class="lab-check"><input type="checkbox" name="consent" required><span>${store} may use these details to answer me. See the <a href="/privacy-policy">privacy policy</a>.</span></label><button class="lab-button">Send message</button></form>
<div><h2>Common questions</h2>${questions.map(([question, answer]) => `<details class="lab-question"><summary>${question}</summary><p>${answer}</p></details>`).join('')}<p><a href="/track-order">Track an order</a></p></div></section>`;
}
function track() {
  return `<section class="lab-intro"><h1>Track an order</h1><p>Enter your order number and checkout email. We email the current status to that address.</p></section>
<section class="lab-section"><form class="lab-form" action="/api/customer-config?commerce_form=tracking" method="post">${field('Order number', 'order_number', 'autocomplete="off" required maxlength="80"')}${field('Checkout email', 'email', 'type="email" autocomplete="email" required maxlength="254"')}<button class="lab-button">Email my order status</button></form><p>Have an account? <a href="/account">See your orders</a></p></section>`;
}
function shippingPolicy() {
  return `<h1>Shipping policy</h1><p>Updated December 24, 2026</p><p>${store} ships to United States addresses only. An approved lab account is required to order.</p>
<h2>Rates</h2><p>Shipping is ${shipping.price} per order. There is one service, so there is nothing to choose at checkout. It is free when your products come to ${shipping.freeFrom} or more after discounts. Checkout shows the exact charge before you pay. Monthly orders follow the same rule each time they ship.</p>
<h2>Dispatch and tracking</h2><p>Orders are prepared after payment is confirmed. After dispatch, tracking details are emailed to you and appear in your account when the carrier supplies them. Delivery times are estimates, not guarantees.</p><p>To see where an order is, sign in to your <a href="/account">account</a> or <a href="/track-order">track it</a> with the order number and your checkout email.</p>
<h2>When a parcel arrives</h2><p>Check the name and size on each label against your order, and write down the lot. Then store the vials dry, dark and at −20 °C, as our <a href="/reference/peptide-storage">storage guide</a> explains. Bac Water stays at room temperature.</p>
<h2>Availability</h2><p>If we cannot fulfil an order, we will contact you to arrange a change or a refund. Ask us before ordering if you need temperature-controlled handling.</p>
<h2>Damaged or missing shipments</h2><p>Email <a href="mailto:${support}">${support}</a> with the order number, tracking number and photographs, within 48 hours of delivery where possible. See the <a href="/refund-policy">refund policy</a>.</p><p>For laboratory research only. Not for human or animal use.</p>`;
}
function checkoutTerms() {
  return `<h1>Checkout terms</h1><p>Updated December 24, 2026</p><p>These terms cover new orders. They sit alongside the <a href="/terms-and-conditions">terms and conditions</a> and the <a href="/research-use-policy">research use policy</a>.</p>
<p>Your order is with ${company.legalName}, ${postal}, which operates ${store}.</p>
<h2>Who can order</h2><p>Only approved US lab accounts can place an order. We may ask for more information, hold an order, or cancel and refund it if we cannot confirm it is for laboratory research.</p>
<h2>Prices and payment</h2><p>Prices are in US dollars. Checkout shows the order total, including shipping and any tax, before you place the order. You pay on this site by card, or with Apple Pay or Google Pay on devices that support them. Stripe processes every payment, and we never see your full card number. An order stays pending until payment is verified. The payment window is normally 24 hours. Do not pay an expired or cancelled order.</p>
<h2>Volume prices</h2><p>You save ${volumeText} units of the same product in one order. All sizes of that product count together. The lower price is applied in your bag and cannot be combined with a code.</p>
<h2 id="monthly">Monthly orders</h2><p>If you choose monthly delivery, you save ${percent(monthly.bps)} on every product in the order. If a volume price is lower, you get the volume price instead.</p><ul>
<li><strong>What you agree to.</strong> We charge the payment method you use today, and again every month for the same order, until you cancel. There is no minimum term and no fee to cancel.</li>
<li><strong>Amount.</strong> A renewal never costs more than the total you agreed to at checkout, including shipping and tax. If our prices go up, we pause your plan and email you instead of charging more.</li>
<li><strong>Reminder.</strong> We email you ${monthly.reminder_days} days before each charge, with the amount and the date.</li>
<li><strong>Skip or cancel.</strong> Open <a href="/subscriptions">Subscriptions</a> in your account at any time before the charge, or email us. Canceling stops all later charges. It does not change orders you already paid for.</li>
<li><strong>Failed payment.</strong> If a charge does not go through, the plan pauses and we email you a link to pay. We do not try the card again on our own.</li>
<li><strong>Lab account.</strong> Renewals are sent only while your lab account is approved. The research use rules apply to every order.</li></ul>
<h2>Shipping</h2><p>We ship to US addresses only. Rates and the free-shipping threshold are in the <a href="/shipping-policy">shipping policy</a>.</p>
<h2>Cancellations and refunds</h2><p>You can cancel an unpaid order from your account. Refunds go back to the card you paid with. See the <a href="/refund-policy">refund policy</a>.</p>
<h2>Store credit and partners</h2><p>Store credit stays in your account and can be used at checkout. We no longer sell memberships or gift cards. Our <a href="/affiliates">affiliate program</a> has its own <a href="/partner-terms">partner terms</a>.</p>
<h2>Questions</h2><p>Email <a href="mailto:${support}">${support}</a>.</p>`;
}
const notFound = () => `<div class="lab-entry"><div class="lab-entry-art" aria-hidden="true"><img src="/assets/lab-store/vials/404-0mg.webp" alt="" width="600" height="1200" loading="lazy"></div>
<section class="lab-form"><h1>Page not found</h1><p>This page has moved or is no longer published. The vial is empty too.</p><p class="lab-actions"><a class="lab-button" href="/peptides">See all peptides</a><a class="lab-button lab-plain" href="/support">Contact support</a></p></section></div>`;
const bagPage = () => `<section class="lab-intro"><h1>Your bag</h1><p data-bag-status role="status">Opening your bag…</p><p class="lab-actions"><button class="lab-button" type="button" data-lab-bag-open>Open bag</button><a class="lab-button lab-plain" href="/peptides">Keep shopping</a></p><noscript><p>Turn on JavaScript to check out, or email ${support}.</p></noscript></section>`;

const subscriptionsPage = () => `<section class="lab-intro"><h1>Subscriptions</h1><p>Your monthly orders. Skip a month or cancel here at any time before the next charge.</p></section>
<section class="lab-section" data-plans><p role="status" data-plans-status>Loading your monthly orders…</p><ul class="lab-plans"></ul><p class="lab-actions" data-plans-next></p><noscript><p>Turn on JavaScript to manage monthly orders, or email ${support}.</p></noscript></section>`;

function build({products, reports, assets}) {
  const data = {products, reports};
  const pages = [
    {path: '/', title: 'Buy Research Peptides Online for US Labs | ' + store, description: `Buy research peptides online: ${products.length} materials in single vials, with public US prices and ${reports.length} lab reports. For approved US labs. Research use only.`, body: home(data)},
    {path: '/peptides', title: 'Research Peptide Vials: Sizes and US Prices', description: `All ${products.length} research peptide vials with sizes and US prices, including BPC-157, GHK-Cu, TB-500, MOTS-c and semaglutide. For approved labs.`, body: peptides(data), type: 'CollectionPage',
      graph: [crumbs('/peptides', 'Peptides'), {'@type': 'ItemList', itemListElement: products.map((item, index) => ({'@type': 'ListItem', position: index + 1, name: item.name, url: origin + '/product/' + item.id}))}]},
    ...products.map(item => productPage(item, reports, products)),
    ...referencePages(data),
    {path: '/lab-reports', title: 'Peptide COAs and Lab Reports by Lot', description: `${reports.length} peptide COAs with HPLC purity, the amount found, laboratory, lot and date. Search by lot or report number and open every original.`, body: labReports(data),
      graph: [crumbs('/lab-reports', 'Lab Reports'), {'@type': 'Dataset', name: 'Purity and amount found in peptide vials', description: `HPLC purity and measured amount from ${reports.length} supplier lab reports on research peptide vials, with the laboratory, lot, report number and date of each.`,
        url: origin + '/lab-reports', creator: {'@id': organization['@id']}, isAccessibleForFree: true, variableMeasured: ['HPLC purity (area percent)', 'Amount found (mg)'], distribution: {'@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: origin + reportFile}}]},
    {path: '/affiliates', title: 'Peptide Affiliate Program for Lab Suppliers', description: `Earn ${rate} of a first order and ${later} of every later one when you send laboratories to ${store}. ${partner.cookie_days}-day links, monthly payouts and ${percent(partner.customer_discount_bps)} off for new customers.`, body: affiliates(data), graph: [crumbs('/affiliates', 'Affiliate Program')]},
    {path: '/about', title: 'About the Store', description: `${store} supplies research peptides in vials to approved US laboratories. What we sell, who can buy and how we check what we publish.`, body: about(data), type: 'AboutPage', graph: [crumbs('/about', 'About')]},
    {path: '/discounts', title: 'Coupon Codes and Discounts', description: `Every current ${store} discount: ${percent(partner.customer_discount_bps)} off a first order with a code, volume prices, monthly savings and free US shipping from ${shipping.freeFrom}.`, body: discounts(), graph: [crumbs('/discounts', 'Discounts')]},
    {path: '/is-molecule-dept-legit', title: 'Is It Legit? What You Can Check', description: `Who runs ${store}, what its lab reports show, how payment and returns work, and what is still missing. Every answer links to its proof.`, body: legit(data), graph: [crumbs('/is-molecule-dept-legit', 'Is it legit?')]},
    {path: '/lab-accounts', title: 'Apply for a Lab Account', description: store + ' sells to approved US laboratories and businesses. See who qualifies, what we decline and how to apply.', body: labAccounts(), graph: [crumbs('/lab-accounts', 'Lab Accounts')]},
    {path: '/support', title: 'Support', description: `Contact ${store} about an order, a lab account, a lot number or a lab report, and read answers to common questions.`, body: supportPage(),
      graph: [crumbs('/support', 'Support'), {'@type': 'FAQPage', mainEntity: questions.map(([name, text]) => ({'@type': 'Question', name, acceptedAnswer: {'@type': 'Answer', text}}))}]},
    {path: '/shipping-policy', title: 'Shipping Policy', description: 'What US shipping costs, when it is free, how orders are tracked, and what to do about a damaged or missing order.', body: prose(shippingPolicy())},
    {path: '/commercial-terms', title: 'Checkout Terms', description: 'Who can order, prices, payment, volume prices, monthly orders, cancellations and refunds.', body: prose(checkoutTerms())},
    ...comparisons(data),
    {path: '/track-order', title: 'Track an Order', description: `Request the current status of a ${store} order by email.`, body: track(), index: false},
    {path: '/subscriptions', title: 'Subscriptions', description: 'Skip or cancel your monthly orders.', body: subscriptionsPage(), index: false},
    {path: '/checkout', title: 'Your Bag', description: 'Review your bag and check out.', body: bagPage(), index: false},
    {path: '/404', title: 'Page Not Found', description: 'This page is no longer published.', body: notFound(), index: false}
  ];
  return pages.map(page => ({path: page.path, index: page.index !== false, html: document({...page, assets})}));
}
// Filled in by client/pay.js for the signed-in buyer.
const payPage = () => `<div class="lab-pay"><section><h1>Payment</h1><p class="lab-pay-status" data-pay-status role="status">Opening your order…</p><noscript><p>Turn on JavaScript to pay by card.</p></noscript>
<form data-pay-form hidden><div class="lab-pay-wallets" data-pay-wallets><div data-pay-wallet-buttons></div><p>Or pay by card</p></div><div data-pay-card></div><p class="lab-pay-error" data-pay-error role="alert"></p><button class="lab-button" type="submit">Pay</button>
<p class="lab-fine"><span data-pay-terms>You are charged once.</span> Stripe processes the payment, and we never see or store your card number. See our <a href="/terms-and-conditions">terms</a> and <a href="/refund-policy">refund policy</a>.</p></form>
<div class="lab-actions" data-pay-next></div></section>
<aside class="lab-summary" data-pay-order hidden aria-label="Order summary"><h2>Order summary</h2><p></p><ul></ul><dl></dl></aside></div>`;

module.exports = {build, document, prose, payPage, reportFile, reportRows, savingsText, origin, support, navigation};
