'use strict';

// One product page: the vial and its order form, the chemistry on its label,
// identity data with sources, lab reports, and answers a lab asks for.
const {store, origin, esc, list, mass, formula, outside, table, crumbs} = require('./html.cjs');
const {support} = require('../../config/brand.json');
const {config: {volume, monthly}, unitCents, volumeBps} = require('../../lib/savings');
const {chemistry, average, monoisotopic, ions} = require('./chemistry.cjs');
const {about, care} = require('./facts.cjs');
const {guides, signal, figures} = require('./reference.cjs');
const {money, shipping, percent, isNamed, code, catalogNumber, fullName, inText, opening, labels, from, vial, card, guideList, answerGrid, reportTable} = require('./parts.cjs');

// What a buyer may send back, written for search engines and assistants:
// seven days, unopened, by post, and the buyer pays the postage unless we
// sent the wrong thing. The address itself is given when a return is approved.
const returnTerms = () => ({'@type': 'MerchantReturnPolicy', applicableCountry: 'US', returnPolicyCountry: 'US', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 7, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility', merchantReturnLink: origin + '/refund-policy'});

const quantities = item => {
  const cents = Math.round(item.variants[0].priceUSD * 100);
  return `<fieldset class="lab-counts"><legend>Quantity and price each</legend>${[1, ...volume.map(tier => tier.units)].map(units => `<label><input type="radio" name="qty" value="${units}"${units === 1 ? ' checked' : ''}><span>${units}</span><span data-each>${money(unitCents(cents, volumeBps(units)) / 100)}</span><em data-save${units === 1 ? ' hidden' : ''}>Save ${percent(volumeBps(units))}</em></label>`).join('')}</fieldset>
<fieldset class="lab-delivery"><legend>Delivery</legend><label><input type="radio" name="delivery" value="once" checked><span>One time</span><span data-once>${money(cents / 100)}</span></label><label><input type="radio" name="delivery" value="monthly"><span>Every month</span><span data-monthly>${money(unitCents(cents, monthly.bps) / 100)}, save ${percent(monthly.bps)}</span></label></fieldset>
<p class="lab-hint" data-monthly-note hidden>For your whole bag. We email you before every charge. Skip or cancel anytime.</p>`;
};

// The label, one tile for each residue or element.
function identityBand(item, facts) {
  if (!facts) return '';
  const atoms = facts.kind === 'formula', order = `${facts.count} residues${facts.copper ? ' and copper' : ''}, read from the N-terminus.`;
  const note = facts.copper ? order + ' The label does not state the copper ratio, so we do not list a mass for the complex.' : `${atoms ? 'Atoms in one molecule.' : order} Average mass ${mass(facts.mass)} g/mol, without counter-ions.`;
  return `<section class="lab-residues"><div class="lab-heading"><h2>${esc(item.name)} ${atoms ? 'formula' : 'sequence'}</h2><p>${note}</p></div>
<ol class="${atoms ? 'lab-atoms' : facts.tiles.length > 20 ? 'lab-many' : ''}">${facts.tiles.map(tile => `<li><span>${tile.note}</span><strong>${tile.mark}</strong><span>${tile.name}</span></li>`).join('')}</ol></section>`;
}

const row = (label, value) => value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '';
function identity(item, facts) {
  const water = item.id === 'bacteriostatic-water', name = opening(item), peptide = facts.free;
  const text = water ? `${name}, or bac water, is ${facts.what}. We sell it in ${list(labels(item))} sizes for laboratory work.`
    : `${name} is ${facts.what}.${facts.mass ? ` Its average mass is ${mass(facts.mass)} g/mol.` : ''} We sell it in ${list(labels(item))} vials for laboratory research.`;
  return `<section class="lab-section lab-split" id="identity"><div><h2>What is ${esc(inText(item))}?</h2><p>${text}</p>
<p class="lab-fine">Sources: ${facts.sources.map(([label, href]) => outside(label, href)).join(', ')}. These figures describe the named compound, not a lot or a vial.</p></div>
<dl class="lab-facts">${row('Also called', esc(facts.also.join(', ')))}${water ? row('Contents', 'Water with 0.9% benzyl alcohol (9 mg/mL)') + row('Benzyl alcohol', `CAS ${facts.cas}, ${formula(facts.formula)}, ${mass(facts.mass)} g/mol`)
    : row('CAS number', facts.cas + (facts.salt ? ` (${facts.salt[0]} salt ${facts.salt[1]})` : ''))
      + (peptide ? row(peptide.name + ' without copper', `${peptide.cas ? 'CAS ' + peptide.cas + ', ' : ''}${formula(peptide.formula)}`)
        : row('Molecular formula', formula(facts.formula)) + row('Average mass', mass(facts.mass, 2) + ' g/mol') + row('Exact mass', mass(facts.exact, 3)) + row('Main LC-MS signals', facts.ions.map(ion => `${signal(ion)} ${ion.mz.toFixed(2)}`).join('<br>')))
      + row('Sequence', esc(facts.sequence).replace(/NH2$/, 'NH<sub>2</sub>')) + row('Residues', facts.residues)}${row('UNII', facts.unii)}${row('Catalog number', catalogNumber(item))}${row(item.variants.length > 1 ? 'Sizes' : 'Size', esc(list(labels(item))))}</dl></section>`;
}

const span = (values, digits) => {const [low, high] = [Math.min(...values), Math.max(...values)].map(value => value.toFixed(digits)); return low === high ? `was ${low}%` : `ran from ${low}% to ${high}%`;};
function documents(item, own) {
  const name = esc(inText(item)), heading = `<h2>${esc(opening(item))} lab reports</h2>`;
  if (!own.length) return `<section class="lab-section lab-split" id="reports">${heading}<div><p>We have no lab report on file for ${name}. Email <a href="mailto:${support}">${support}</a> to ask what documentation is available for the lot in stock.</p><p><a href="/reference/peptide-coa">How to read a COA</a></p></div></section>`;
  const labs = new Set(own.map(report => report.lab)).size, shares = figures(own).amounts.map(report => report.share * 100);
  return `<section class="lab-section" id="reports">${heading}<p>${own.length === 1 ? 'One supplier sample was tested.' : `${own.length} supplier samples were tested by ${labs} ${labs === 1 ? 'laboratory' : 'laboratories'}.`} HPLC purity ${span(own.flatMap(report => report.purity.map(Number)), 2)}${shares.length ? `, and the amount found ${span(shares, 0)} of the label` : ''}. The reports are not matched to a ${store} inventory lot, so ask support which lot is in stock. <a href="/reference/peptide-coa">How to read a COA</a></p>${reportTable(own)}</section>`;
}

// Every size and quantity price in one table, worked out the way the bag does it.
function prices(item) {
  const steps = [1, ...volume.map(tier => tier.units)], weighed = item.variants.every(variant => / mg$/.test(variant.sizeLabel));
  const cost = (variant, bps) => money(unitCents(Math.round(variant.priceUSD * 100), bps) / 100);
  const name = esc(inText(item));
  return `<section class="lab-section" id="prices"><h2>${esc(opening(item))} prices</h2><p>${opening(item) === name ? name : esc(opening(item))} starts at ${money(Math.min(...item.variants.map(variant => variant.priceUSD)))}${volume.length ? `, and the price each falls as you add more of it. Sizes count together` : ''}. A monthly order saves ${percent(monthly.bps)}. See <a href="/discounts">every discount</a>.</p>
${table(item.name + ' prices by size and quantity', ['Size', ...(weighed ? ['Per mg'] : []), ...steps.map(units => units === 1 ? '1 vial' : `Each, from ${units}`), 'Monthly'], item.variants.map(variant => [esc(variant.sizeLabel), ...(weighed ? [money(variant.priceUSD / parseFloat(variant.sizeLabel))] : []), ...steps.map(units => cost(variant, volumeBps(units))), cost(variant, monthly.bps)]))}</section>`;
}

const peaks = values => values.map(ion => `${signal(ion)} at m/z ${ion.mz.toFixed(2)}`);
function answers(item, facts) {
  const name = esc(inText(item)), first = esc(opening(item)), own = care(item), peptide = facts.free, storage = ' Our <a href="/reference/peptide-storage">storage guide</a> has the details.';
  if (item.id === 'bacteriostatic-water') return [
    ['How long is bacteriostatic water good for?', '28 days after it is first opened, unless its maker says otherwise. That is the limit the US pharmacy standard USP &lt;797&gt; sets for an opened container with a preservative. Unopened, it keeps until the date on its label.'],
    ['How is it different from sterile water?', 'Sterile water has no preservative, so it is used once and thrown away. Our guide <a href="/reference/bacteriostatic-water-vs-sterile-water">compares the two</a>.'],
    ['Does it need to be refrigerated?', 'Not before it is opened. Keep it at room temperature, out of direct light, and do not freeze it. Once a peptide is dissolved in it, follow the storage rules for that peptide.'],
    ['Can it affect an assay?', 'Yes. Benzyl alcohol absorbs UV light, so it gives its own peak in HPLC, and it can affect cells. Run a blank, or use sterile water where that matters.']
  ];
  const cas = peptide ? `The copper complex has CAS number ${facts.cas}.${peptide.cas ? ` The peptide without copper, ${peptide.name}, has its own number, ${peptide.cas}.` : ''}`
    : `${first} has CAS number ${facts.cas}.${facts.salt ? ` The ${facts.salt[0]} salt has its own number, ${facts.salt[1]}.` : ''} The formula is ${formula(facts.formula)}.`;
  const spectrum = peptide ? `Acid in the mobile phase can strip the copper, so look for the peptide ${peptide.name}: ${peaks(ions(monoisotopic(peptide.formula))).join(' and ')}. Its average mass is ${mass(average(peptide.formula))} g/mol. A separate metal test measures the copper.`
    : `The exact mass is ${mass(facts.exact, 3)}. In positive mode, look for ${list(peaks(facts.ions))}.${facts.ions.length > 2 ? ' Larger peptides carry more charges, so they show up well below their full mass.' : ''}`;
  const keep = facts.keep ? facts.keep + storage : `Keep the dry powder sealed, dark and at −20 °C, or at −80 °C for long storage.${!own ? '' : own.oxidizes ? ` ${first} contains ${list(own.found.filter(residue => /methionine|tryptophan|cysteine/.test(residue)))}, which oxidizes in air, so close an opened vial under nitrogen or argon.`
    : own.found.length ? ` ${first} contains ${list(own.found)}, which ${own.found.length > 1 ? 'break' : 'breaks'} down in solution, so keep solutions for days and not weeks.` : ` ${first} has none of the five residues that cause most storage problems.`}${storage}`;
  return [facts.ask, [`What is the CAS number of ${name}?`, cas], [`What mass should LC-MS show for ${name}?`, spectrum], [`How should ${name} be stored?`, keep]];
}

// Buyers search for "BPC-157 peptide", so the heading says what the material is. NAD+ and water are not peptides.
const heading = item => ['nad', 'bacteriostatic-water'].includes(item.id) ? fullName(item) : fullName(item) + ' peptide';

// The guides that answer the next question about this material: its comparison first, then the general ones.
const compared = {'ahk-cu': 'ahk-cu-vs-ghk-cu', 'ghk-cu': 'ahk-cu-vs-ghk-cu', 'tb-500': 'tb-500-vs-thymosin-beta-4', semax: 'semax-vs-selank', selank: 'semax-vs-selank', 'bacteriostatic-water': 'bacteriostatic-water-vs-sterile-water'};
const reading = item => [compared[item.id], 'peptide-calculator', 'peptide-storage', 'peptide-coa', 'lyophilized-peptides'].filter(Boolean).slice(0, 4).map(name => guides.find(guide => guide.path === '/reference/' + name));

function product(item, reports, products) {
  const own = reports.filter(report => report.product === item.id), first = item.variants[0], facts = about(item);
  const at = products.indexOf(item), more = [1, 2, 3, 4].map(step => products[(at + step) % products.length]);
  return `<section class="lab-product" data-product="${item.id}" data-name="${esc(item.name)}"><div class="lab-stage lab-photo"><nav class="lab-crumbs" aria-label="Breadcrumb"><a href="/peptides">Peptides</a> / <span aria-current="page">${esc(item.name)}</span></nav>${vial(item, {attrs: ' data-photo fetchpriority="high"'})}</div>
<form data-buy><p class="lab-number">${catalogNumber(item)}</p><h1>${esc(heading(item))}</h1>${isNamed(item) ? '' : `<p class="lab-code">${code(item)}</p>`}<p>${esc(item.description)}</p>
<fieldset class="lab-sizes"><legend>Size</legend>${item.variants.map((variant, index) => `<label><input type="radio" name="size" value="${esc(variant.size)}" data-id="${variant.id}" data-image="${variant.image}" data-cents="${Math.round(variant.priceUSD * 100)}" data-label="${esc(variant.sizeLabel)}"${index ? '' : ' checked'}><span>${esc(variant.sizeLabel)}</span><span>${money(variant.priceUSD)}</span></label>`).join('')}</fieldset>
${quantities(item)}
<button class="lab-button" type="submit" data-add>Add to bag, ${money(first.priceUSD)}</button><p role="status" data-status></p>
<ul class="lab-notes"><li>Approved US labs only. <a href="/lab-accounts">Apply for an account</a></li><li>${own.length ? `<a href="#reports">${own.length} supplier lab ${own.length === 1 ? 'report' : 'reports'}</a> on file` : 'No lab report on file yet'}</li><li><a href="/shipping-policy">US shipping</a> is ${shipping.price}, and free from ${shipping.freeFrom}</li><li>Need more than 100? <a href="mailto:${support}?subject=${encodeURIComponent('Quote for ' + item.name)}">Ask for a quote</a></li></ul>
<p class="lab-warning">For laboratory research only. Not for human or animal use. Not a drug, supplement, food or cosmetic.</p></form></section>
${identityBand(item, chemistry(item))}${identity(item, facts)}${documents(item, own)}${prices(item)}
<section class="lab-section lab-soft"><h2>Questions about ${esc(inText(item))}</h2>${answerGrid(answers(item, facts))}</section>
<section class="lab-section"><div class="lab-heading"><h2>Guides for ${esc(inText(item))}</h2><a href="/reference">All guides</a></div>${guideList(reading(item))}</section>
<section class="lab-section"><div class="lab-heading"><h2>Next in the catalog</h2><a href="/peptides">All ${products.length} products</a></div><ul class="lab-grid">${more.map(other => card(other)).join('')}</ul></section>`;
}

// The same facts for search engines. Everything here is also written on the page.
function graph(item, path) {
  const facts = about(item), image = `${origin}/assets/lab-store/square/${item.id}.jpg`, water = item.id === 'bacteriostatic-water', name = fullName(item);
  const property = (label, value) => value ? [{'@type': 'PropertyValue', name: label, value: String(value)}] : [];
  return [{'@type': 'ProductGroup', '@id': origin + path + '#product', name, ...(facts.also.length ? {alternateName: facts.also} : {}), description: item.description, url: origin + path, productGroupID: item.id,
    image, brand: {'@type': 'Brand', name: store}, variesBy: 'https://schema.org/size', audience: {'@type': 'BusinessAudience', name: 'Approved US laboratories and businesses'},
    additionalProperty: water ? property('Contents', 'Water with 0.9% benzyl alcohol') : [...property('CAS number', facts.cas), ...property('Molecular formula', facts.formula), ...property('Average mass', facts.mass && mass(facts.mass, 2) + ' g/mol'), ...property('Sequence', facts.sequence), ...property('UNII', facts.unii)],
    hasVariant: item.variants.map(variant => ({'@type': 'Product', name: name + ' ' + variant.sizeLabel, sku: variant.id + '-' + variant.sizeLabel.replace(/\s+/g, '').toLowerCase(), size: variant.sizeLabel, image,
      description: item.description + ' For laboratory research only.', offers: {'@type': 'Offer', url: origin + path, price: variant.priceUSD.toFixed(2), priceCurrency: 'USD', seller: {'@id': origin + '/#organization'},
        eligibleRegion: {'@type': 'Country', name: 'US'}, eligibleCustomerType: 'http://purl.org/goodrelations/v1#Business', hasMerchantReturnPolicy: returnTerms()}}))}, crumbs(path, name, ['Peptides', '/peptides'])];
}

const short = item => {
  const values = labels(item), unit = values[0].split(' ')[1];
  return values.length > 3 ? `${parseFloat(values[0])} to ${values.at(-1)}` : values.length === 3 ? list(values.map((value, index) => index === 2 ? value : value.replace(' ' + unit, ''))) : list(values);
};
function title(item) {
  if (item.id === 'bacteriostatic-water') return `Bacteriostatic Water (Bac Water), ${short(item)}`;
  if (item.group === 'GLP-1 & Metabolic') return `${item.name} Research Peptide Vials, ${short(item)}`;
  if (item.id === 'epithalon') return `Epithalon (Epitalon) Peptide Vials, ${short(item)}`;
  return `${item.name} ${item.id === 'nad' ? 'Vials for Research' : 'Peptide Vials'}, ${short(item)}`;
}
function description(item, reports) {
  const facts = about(item), own = reports.filter(report => report.product === item.id).length;
  if (item.id === 'bacteriostatic-water') return `Bacteriostatic water with 0.9% benzyl alcohol in ${short(item)}, ${from(item).toLowerCase()}. How long it keeps and how it differs from sterile water.`;
  return `${item.name} in ${short(item)} vials, ${from(item).toLowerCase()}. CAS ${facts.cas}, ${facts.mass ? 'mass' : 'identity'}, LC-MS signals and ${own ? `${own} public lab ${own === 1 ? 'report' : 'reports'}` : 'storage data'}. US labs only, research use.`;
}
const productPage = (item, reports, products) => {
  const path = '/product/' + item.id;
  return {path, title: title(item), description: description(item, reports), body: product(item, reports, products), image: `/assets/lab-store/share/${item.id}.jpg`, graph: graph(item, path)};
};
module.exports = {productPage};
