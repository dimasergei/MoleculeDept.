'use strict';

const pricing = require('../display-pricing.js');
const {publicPriceMarkup} = require('./public-price-markup.cjs');
const {productSources, compoundNotes} = require('./product-research-notes.cjs');
const {availabilityFor, availabilityConfirmedOn} = require('./product-availability.cjs');
const {validReport, safeUrl, reportSourceUrl} = require('../supplier-coas.js');
const supplierReports = require('../data/supplier-coas.json').reports;
const catalogById = new Map(require('./catalog.json').map(product => [product.id, product]));

// Restate a catalog blurb as a sentence: drop the trailing period and lower-case
// the leading word only when it is a plain adjective, never a proper noun or code.
function blurbSentence(product) {
  const blurb = String(product.blurb || '').trim().replace(/\.$/, '');
  const first = blurb.split(/\s+/)[0] || '';
  const plain = /^[A-Z][a-z]+$/.test(first) && !/^(?:BPC|TB|GHK|AHK|NAD|CJC|KPV|LL|DSIP|VIP|MOTS|PT|SS|ARA|AOD|Snap8|Glow|KLOW|Thymosin|Semax|Selank|Adamax|Pinealon|Kisspeptin|Oxytocin|Melanotan|Glutathione|Epithalon|Ipamorelin|Sermorelin|Tesamorelin|Retatrutide|Tirzepatide|Semaglutide|Cagrilintide)$/.test(first);
  const body = plain ? first.toLowerCase() + blurb.slice(first.length) : blurb;
  return body;
}

// Default handling/notes for any compound without a specific entry.
const defaultNotes = product => {
  const body = String(product.blurb || '').trim().replace(/\.$/, '');
  const blendMass = product.variants.some(variant => variant.size.includes('/'))
    ? 'Each component mass is shown separately in the selected variant.'
    : 'The listed size is the total blend mass; component amounts require a separate specification.';
  const identity = product.premixed_blend
    ? product.name + ' is a premixed research blend with multiple components supplied together. ' + blendMass
    : product.name + ': ' + body + '.';
  return {
    identity: identity.replace(/\s+/g, ' ').replace(/ \./g, '.'),
    research: product.premixed_blend
      ? 'Compare the stated components and their quantities before comparing blends. A study or report on one isolated component does not describe the complete premixed material.'
      : 'Compare the named material, stated size and analytical specification when sourcing this product. The documentation guide explains how to distinguish identity, chromatographic purity and measured content.',
    sourcing: 'The testing page lists the supplier documents currently on file and identifies gaps in coverage. A matching product name or strength does not establish the lot assigned to an order. Request the exact fulfilled-lot document when ordering.',
    related: []
  };
};

const {productSearchName, productSearchTitle} = require('./product-search-name.cjs');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

// These descriptions use the documented identity for high-interest and easily confused listings.
const identitySummaries = {
  '5-amino-1mq': '5-Amino-1MQ is 5-amino-1-methylquinolinium, a small molecule studied as an NNMT inhibitor.',
  nad: 'NAD+ is the oxidized form of nicotinamide adenine dinucleotide, a coenzyme used in redox research.',
  'bac-3': 'This Reconstitution Solution listing specifies a 3 mL container for laboratory use. Check the product documentation for composition.',
  'bac-10': 'This Reconstitution Solution listing specifies a 10 mL container for laboratory use. Check the product documentation for composition.',
  'bpc-157': 'BPC-157 is a synthetic research peptide with 15 amino acid residues. Compare the labelled vial strength with the supplier’s sample report.',
  retatrutide: 'Retatrutide (LY3437943) is a research peptide with a 39-residue backbone. Compare vial sizes and match the selected strength with the available records.',
  pinealon: 'Pinealon is the synthetic tripeptide Glu-Asp-Arg. Check the 10 mg vial label against the available sample documentation.'
};

function catalogDescription(product) {
  if (product.category === 'supplies') return identitySummaries[product.id] || product.blurb;
  const summary = identitySummaries[product.id] || productSearchName(product) + ': ' + product.blurb;
  const strengths = product.variants.map(variant => variant.size.replace(/(\d)(mg|mcg|mL|IU)\b/gi, '$1 $2')).join(', ');
  return summary + ' Listed vial sizes: ' + strengths + '.';
}

function productTitle(product, brand = 'PURE') {
  if (product.category !== 'supplies') return productSearchTitle(product, brand);
  const sizes = product.variants.map(variant => variant.size.replace(/(\d)(mg|mcg|mL|IU)\b/gi,'$1 $2'));
  return product.name + ', ' + sizes.join(' & ') + ' Laboratory Supply | ' + brand;
}

function productReportSummary(product, records = supplierReports) {
  const sizes = new Set(product.variants.map(variant => variant.size));
  const matches = records.filter(report => validReport(report) && report.product_id === product.id && sizes.has(report.size))
    .sort((a, b) => String(b.report_date || '').localeCompare(String(a.report_date || '')) || a.id.localeCompare(b.id));
  if (!matches.length) return '';
  const selected = [];
  for (const variant of product.variants) {
    const report = matches.find(item => item.size === variant.size);
    if (report) selected.push(report);
    if (selected.length === 2) break;
  }
  for (const report of matches) {
    if (selected.length === 2) break;
    if (!selected.some(item => item.id === report.id)) selected.push(report);
  }
  const library = '/coas?product=' + encodeURIComponent(product.id);
  const entries = selected.map(report => {
    const original = reportSourceUrl(report);
    const verification = safeUrl(report.verification_url);
    return '<li data-product-report-id="' + escape(report.id) + '" data-product-report-size="' + escape(report.size) + '">'
      + '<strong>' + escape(product.name + ' · ' + report.size) + '</strong>'
      + '<p>Laboratory: ' + escape(report.lab_name) + '. Report: ' + escape(report.report_id) + '. Reported lot: ' + escape(report.lot) + (report.report_date ? '. Report date: ' + escape(report.report_date) : '') + '.</p>'
      + '<p>Supplier source: ' + escape(report.supplier) + '. Report client: ' + escape(report.report_client) + '.</p>'
      + (report.verification_status === 'supplier_original_inspected_lab_confirmation_unavailable' ? '<p>Laboratory verification: Not independently confirmed.</p>' : '')
      + (original ? '<a href="' + escape(original) + '" target="_blank" rel="noopener noreferrer">' + (report.document_type === 'images' ? 'Open supplier record' : 'Open original PDF') + '</a>' : '')
      + (verification ? ' · <a href="' + escape(verification) + '" target="_blank" rel="noopener noreferrer">Verify certificate</a>' : '')
      + ' · <a href="' + library + '&amp;size=' + encodeURIComponent(report.size) + '#report-' + encodeURIComponent(report.id) + '">All reports for ' + escape(report.size) + '</a></li>';
  }).join('');
  return '<section data-product-report-summary aria-labelledby="product-report-title"><h2 id="product-report-title">Supplier reports for listed strengths</h2>'
    + '<p>These selected references match this product name and listed strength. Each report describes its submitted sample; a match to the lot supplied with your order is not confirmed.</p>'
    + '<ul>' + entries + '</ul><p><a href="' + library + '">Browse all reports for ' + escape(product.name) + '</a> or <a href="/contact">request the report for your fulfilled lot</a>.</p></section>';
}

function productIntro(product, {currency = pricing.defaultCurrency, image = null} = {}) {
  const code = String(currency).toUpperCase();
  const url = (code === 'CAD' ? '/ca' : '') + '/product/' + encodeURIComponent(product.id);
  const first = product.variants[0];
  const notes = compoundNotes[product.id] || defaultNotes(product);
  const isSupply = product.category === 'supplies';
  const sizes = product.variants.map(variant => variant.size).join(', ');
  const availableSizes = product.variants.filter(variant => availabilityFor(product.id, variant.size));
  const availability = availableSizes.length
    ? '<p data-product-availability data-availability-confirmed="' + escape(availabilityConfirmedOn) + '">Available to order: ' + availableSizes.map(variant => '<span data-available-size="' + escape(variant.size) + '">' + escape(variant.size) + '</span>').join(', ') + '.</p>'
    : '';

  const relatedList = [...new Set(notes.related || [])]
    .filter(id => id !== product.id && catalogById.has(id))
    .map(id => {
      const related = catalogById.get(id);
      const label = related.category === 'supplies' && related.variants.length === 1
        ? related.name + ' ' + related.variants[0].size : related.name;
      return '<a href="/product/' + encodeURIComponent(id) + '">' + escape(label) + '</a>';
    })
    .join(', ');

  const identityBlock = [
    '<h2>Identity and characterization</h2>',
    '<p>' + escape(notes.identity) + '</p>'
  ].join('\n');

  const researchBlock = isSupply ? '' : [
    '<h2>What the research examines</h2>',
    '<p>' + escape(notes.research) + '</p>'
  ].join('\n');

  const comparisons = {
    'bpc-157': 'bpc-157-vs-tb-500', 'tb-500': 'bpc-157-vs-tb-500',
    'glow': 'glow-vs-klow', 'klow': 'glow-vs-klow',
    'tirzepatide': 'tirzepatide-vs-retatrutide', 'retatrutide': 'tirzepatide-vs-retatrutide'
  };
  const reading = {
    'ghk-cu': '<a href="/research-documentation/ghk-cu-copper-complex-identity">How to identify the GHK-Cu copper complex</a>',
    'tb-500': '<a href="/research-documentation/tb-500-and-thymosin-naming">TB-500 and thymosin naming</a>'
  };
  const comparisonLabels = {
    'bpc-157-vs-tb-500': 'Compare BPC-157 and TB-500 records',
    'glow-vs-klow': 'Compare GLOW and KLOW blend labels',
    'tirzepatide-vs-retatrutide': 'Compare tirzepatide and retatrutide documentation'
  };
  const slug = comparisons[product.id];
  const links = [reading[product.id], slug && '<a href="/research-documentation/' + slug + '">' + comparisonLabels[slug] + '</a>'].filter(Boolean);
  const sourcingBlock = [
    '<h2>Documentation and lots</h2>',
    '<p>' + escape(notes.sourcing) + '</p>',
    links.length ? '<p>' + links.join(' · ') + '</p>' : '',
    '<p>Read <a href="/research-documentation/reading-a-coa">how to read a certificate of analysis</a>, and use the <a href="/research-documentation/supplier-checklist">supplier checklist</a> when comparing sources.</p>'
  ].join('\n');
  const sourceLinks = (notes.sources || []).map(key => productSources[key]).filter(Boolean)
    .map(source => '<li><a href="' + escape(source.url) + '" rel="noopener noreferrer">' + escape(source.title) + '</a></li>').join('');
  const sourcesBlock = sourceLinks ? '<h2>Sources for the research notes</h2><ul>' + sourceLinks + '</ul>' : '';

  const faqBlock = isSupply ? '' : [
    '<h2>Common questions</h2>',
    '<details><summary>Where can I confirm storage conditions?</summary><p>Request the supplier\u2019s conditions for the exact material and lot, including the stated form and unopened storage requirements. Conditions for a different preparation or a paper\u2019s experimental sample do not establish conditions for this vial.</p></details>',
    '<details><summary>What sizes are listed?</summary><p>' + escape(sizes) + '. Prices are shown in the table above and at checkout.</p></details>',
    '<details><summary>Which report applies to my vial?</summary><p>A report describes the sample it names. Match the batch or lot identifier on the vial to the report before treating it as evidence about that container.</p></details>'
  ].join('\n');

  const rows = product.variants.map(variant => {
    if (!variant.size || !Number.isFinite(variant.price) || variant.price < 0) throw Error('Invalid catalog variant for ' + product.id);
    return '<tr><th scope="row"><a href="' + (product.variants.length === 1 ? url : url + '?size=' + encodeURIComponent(variant.size)) + '">' + escape(variant.size) + '</a></th><td>' + publicPriceMarkup(Math.round(variant.price * 100), {currency: code}) + '</td></tr>';
  }).join('');

  const picture = image
    ? '<div class="ap-detail-image"><img src="' + escape(image) + '" width="1081" height="1455" alt="' + escape(product.name + ' ' + first.size + ' PURE product label') + '" decoding="async" fetchpriority="high"></div>'
    : '';

  return '<section class="ap-container ap-product-layout" data-product-static><div class="ap-detail-copy">'
    + '<p>' + (isSupply ? 'Laboratory supplies' : 'Laboratory research') + '</p>'
    + '<h1>' + escape(product.name) + '</h1>'
    + '<p>' + escape(product.blurb) + '</p>'
    + '<div data-product-reference>' + availability + identityBlock
    + '\n<h2>Sizes and prices</h2><table><caption>Catalog prices per unit</caption><thead><tr><th scope="col">Size</th><th scope="col">Price</th></tr></thead><tbody>' + rows + '</tbody></table>'
    + researchBlock
    + sourcingBlock
    + productReportSummary(product)
    + sourcesBlock
    + faqBlock
    + (relatedList ? '\n<h2>Related materials</h2><p>' + relatedList + '</p>' : '')
    + '\n<p>For laboratory research only. Not for human or animal use.</p>'
    + '\n<p>Review <a href="/coas?product=' + encodeURIComponent(product.id) + '">product documentation</a> and request the report for your fulfilled lot. Listed prices exclude shipping and applicable taxes; final totals are shown at checkout.</p>'
    + '\n<p><a href="/shop">Browse the research catalog</a> \u00b7 <a href="/shipping-policy">Shipping information</a></p>'
    + '<noscript><p>Enable JavaScript to select a quantity and order, or <a href="/contact">contact PURE</a> for assistance.</p></noscript>'
    + '</div></div>' + picture + '</section>';
}

module.exports = {productTitle, productIntro, compoundNotes, productReportSummary, identitySummaries, catalogDescription};
