'use strict';

// One product page: the vial and its order form, the chemistry on its label,
// identity data with sources, lab reports, and answers a lab asks for.
const {store, origin, esc, list, mass, formula, outside, table, crumbs, plain} = require('./html.cjs');
const {support} = require('../../config/brand.json');
const {config: {volume, monthly}, unitCents, volumeBps} = require('../../lib/savings');
const {chemistry, average, monoisotopic, ions} = require('./chemistry.cjs');
const {about, care} = require('./facts.cjs');
const {guides, signal, figures, netCharge} = require('./reference.cjs');
const {money, shipping, percent, isNamed, code, catalogNumber, fullName, inText, opening, labels, from, vial, card, guideList, answerGrid, reportTable} = require('./parts.cjs');

// What a buyer may send back, written for search engines and assistants:
// seven days, unopened, by post, and the buyer pays the postage unless we
// sent the wrong thing. The address itself is given when a return is approved.
const returnTerms = () => ({'@type': 'MerchantReturnPolicy', applicableCountry: 'US', returnPolicyCountry: 'US', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 7, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility', merchantReturnLink: origin + '/refund-policy'});

// One vial at a time, as Google reads it: free only when that vial alone reaches the threshold.
const delivery = variant => ({'@type': 'OfferShippingDetails', shippingRate: {'@type': 'MonetaryAmount', value: variant.priceUSD >= parseFloat(shipping.freeFrom.slice(1)) ? '0.00' : shipping.price.slice(1), currency: 'USD'}, shippingDestination: {'@type': 'DefinedRegion', addressCountry: 'US'}});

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
  return `<section class="lab-section" id="reports">${heading}<p>${own.length === 1 ? 'One supplier sample was tested.' : `${own.length} supplier samples were tested by ${labs} ${labs === 1 ? 'laboratory' : 'laboratories'}.`} HPLC purity ${span(own.flatMap(report => report.purity.map(Number)), 2)}${shares.length ? `, and the amount found ${span(shares, 0)} of the label` : ''}. ${own.some(report => report.lot) ? 'Match the lot on your vial to the lot on the report.' : `These reports print no lot number, so email <a href="mailto:${support}">${support}</a> with the one on your vial.`} <a href="/reference/peptide-coa">How to read a COA</a></p>${reportTable(own)}</section>`;
}

// The three materials the FDA watches most closely. Their pages stay with identity data, reports and prices.
const studied = ['semaglutide', 'tirzepatide', 'retatrutide'];

// What a bench needs before the vial is opened: how many molecules it holds, and what the
// sequence says about solvent, detection and shelf life. All of it is worked out from the published formula.
function bench(item, facts) {
  const peptide = facts.free, weight = peptide ? average(peptide.formula) : facts.mass, name = esc(inText(item)), first = esc(opening(item));
  if (['bacteriostatic-water', ...studied].includes(item.id)) return '';
  const charge = netCharge(item), chain = facts.letters || '', count = letter => [...chain].filter(one => one === letter).length, light = count('W') * 5500 + count('Y') * 1490;
  const whole = facts.id !== 'tb-500' && chain && !facts.free, sized = item.variants.filter(variant => / mg$/.test(variant.sizeLabel));
  const micromoles = variant => parseFloat(variant.sizeLabel) / weight * 1000, figure = value => value.toLocaleString('en-US', {maximumSignificantDigits: 3});
  const notes = [
    `One milligram of ${peptide ? `the peptide ${peptide.name}` : name} is ${figure(1000 / weight)} µmol, because its average mass is ${mass(weight)} g/mol. Two materials with the same milligrams can differ widely in molecules, so plan an assay in moles and weigh in milligrams.${peptide ? ' The figures below leave out the copper, because the label does not state the ratio.' : ''}`,
    ...(charge ? [`Counting the ends of the chain, ${name} has ${charge.acid} acidic and ${charge.base} basic ${charge.base === 1 ? 'group' : 'groups'}, so it is ${charge.kind.toLowerCase()}. ${charge.kind === 'Basic' ? 'If it is slow to dissolve in water or buffer, a drop of dilute acetic acid is the usual next step.' : charge.kind === 'Acidic' ? 'If it is slow to dissolve in water or buffer, a drop of 0.1% aqueous ammonia is the usual next step.' : 'Buffer near pH 7 is the first thing to try. If it stays cloudy, a little DMSO or acetic acid comes next.'} The <a href="/reference/peptide-solubility">guide to dissolving a peptide</a> explains why.`] : []),
    ...(whole ? [light ? `It absorbs at 280 nm, because it contains ${list([...(count('W') ? ['tryptophan'] : []), ...(count('Y') ? ['tyrosine'] : [])])}. The calculated molar absorption is about ${light.toLocaleString('en-US')} M⁻¹cm⁻¹, enough to estimate a concentration by UV.` : `It contains no tryptophan or tyrosine, so it is almost invisible at 280 nm. Read it at 214 or 220 nm, where the peptide bond absorbs, and do not rely on a 280 nm reading for its concentration.`] : [])
  ];
  return `<section class="lab-section" id="bench"><h2>Working with ${name} in the lab</h2>${notes.map(note => `<p>${note}</p>`).join('')}
${table(`Moles of ${item.name} in each vial`, ['Vial', 'Amount of substance', 'Volume for a 1 mM stock'], sized.map(variant => [esc(variant.sizeLabel), figure(micromoles(variant)) + ' µmol', figure(micromoles(variant)) + ' mL']))}
<p class="lab-fine">Worked out from the milligrams on the label. If a report gives the amount found, use that figure in our <a href="/reference/peptide-calculator">calculator</a>. For laboratory use only.</p></section>`;
}

// Whether a medicine with this ingredient exists. Our vials are never one, and each answer says so.
const approved = item => ['semaglutide', 'tirzepatide'].includes(item.id)
  ? `${esc(item.name)} is the active ingredient of medicines the FDA has approved. This vial is not one of them, has not been reviewed by the FDA and cannot replace one. It is for laboratory research only.`
  : item.id === 'retatrutide' ? 'No. Retatrutide was still an investigational drug in December 2026, and the FDA says that it is not part of any approved drug. This vial is for laboratory research only.'
  : `No. ${esc(opening(item))} is not an FDA-approved drug, and we do not offer it as one. It is sold here as a laboratory material, not for human or animal use.`;

// Bacteriostatic water is bought by volume and shelf life, so its page answers those first.
function waterGuide(item) {
  if (item.id !== 'bacteriostatic-water') return '';
  const rows = item.variants.map(variant => {const ml = parseFloat(variant.sizeLabel); return [esc(variant.sizeLabel), money(variant.priceUSD), money(variant.priceUSD / ml), ml <= 3 ? 'One short run of work' : ml <= 10 ? 'Several stocks within 28 days' : 'A bench that opens it every day'];});
  return `<section class="lab-section" id="choose"><h2>Which size of bac water?</h2><p>Pick the one your laboratory will finish within 28 days of opening it. After that it is thrown away, so a large container is only cheaper if you use it.</p>
${table('Bacteriostatic water sizes', ['Size', 'Price', 'Per mL', 'Suits'], rows)}</section>
<section class="lab-section" id="uses"><h2>Bac water for peptides in the lab</h2><p>Laboratories use it as a solvent for freeze-dried peptides when one stock will be opened several times. The 0.9% benzyl alcohol keeps bacteria from multiplying between uses. Most short peptides that dissolve in plain water dissolve in it too, and our <a href="/reference/peptide-solubility">guide to dissolving a peptide</a> says what to try when one does not.</p>
<p>It is the wrong choice for some work. Benzyl alcohol absorbs UV light, so it shows up in HPLC, and it can affect cells. Use <a href="/reference/bacteriostatic-water-vs-sterile-water">sterile water</a> there.</p>
<p>This is a laboratory solvent. It is not the prescription product that hospitals and pharmacies use, and it cannot replace it.</p></section>`;
}

// Every size and quantity price in one table, worked out the way the bag does it.
function prices(item) {
  const steps = [1, ...volume.map(tier => tier.units)], weighed = item.variants.every(variant => / mg$/.test(variant.sizeLabel));
  const cost = (variant, bps) => money(unitCents(Math.round(variant.priceUSD * 100), bps) / 100);
  const name = esc(inText(item));
  return `<section class="lab-section" id="prices"><h2>${esc(opening(item))} prices</h2><p>${opening(item) === name ? name : esc(opening(item))} starts at ${money(Math.min(...item.variants.map(variant => variant.priceUSD)))}${volume.length ? `, and the price each falls as you add more of it. Sizes count together` : ''}. A monthly order saves ${percent(monthly.bps)}. See <a href="/discounts">every discount</a>.</p>
${table(item.name + ' prices by size and quantity', ['Size', ...(weighed ? ['Per mg'] : []), ...steps.map(units => units === 1 ? '1 vial' : `Each, from ${units}`), 'Monthly'], item.variants.map(variant => [esc(variant.sizeLabel), ...(weighed ? [money(variant.priceUSD / parseFloat(variant.sizeLabel))] : []), ...steps.map(units => cost(variant, volumeBps(units))), cost(variant, monthly.bps)]))}</section>`;
}

// How else buyers write the name. A search engine treats some of these as different words.
const spellings = {'ghk-cu': 'GHKCu, GHK Cu', 'ahk-cu': 'AHKCu, AHK Cu', 'bpc-157': 'BPC157, BPC 157', 'tb-500': 'TB500, TB 500', 'll-37': 'LL37, LL 37', 'mots-c': 'MOTSc, MOTS c', epithalon: 'Epitalon, Epithalone', nad: 'NAD, NAD plus', 'bacteriostatic-water': 'bac water, bacterial static water'};
// What a buyer asks about price and size. Every figure comes from the catalog, the way the bag works it out.
function buyingAnswers(item) {
  const name = esc(inText(item)), sorted = [...item.variants].sort((a, b) => a.priceUSD - b.priceUSD), low = sorted[0], top = volume.at(-1);
  const amount = variant => parseFloat(variant.sizeLabel), unit = low.sizeLabel.split(' ')[1], rate = variant => variant.priceUSD / amount(variant), best = [...item.variants].sort((a, b) => rate(a) - rate(b))[0];
  const each = variant => money(unitCents(Math.round(variant.priceUSD * 100), volumeBps(top.units)) / 100), per = value => value < .1 ? '$' + value.toFixed(3) : money(value);
  const cost = `${sorted.map(variant => `${esc(variant.sizeLabel)} is ${money(variant.priceUSD)}`).join(', ')}. ${sorted.length > 1 ? `The lowest price per ${unit} is ${per(rate(best))}, at ${esc(best.sizeLabel)}. ` : `That is ${per(rate(low))} per ${unit}. `}From ${top.units} vials the ${esc(low.sizeLabel)} size falls to ${each(low)}.`;
  const rows = [[`How much does ${name} cost?`, cost]];
  if (sorted.length > 1) {
    const large = sorted.at(-1), saved = Math.round((1 - rate(large) / rate(low)) * 100);
    rows.push([`Should a lab order ${esc(low.sizeLabel)} or ${esc(large.sizeLabel)}?`, `${saved > 0 ? `The ${esc(large.sizeLabel)} vial costs ${saved}% less per ${unit}.` : `The ${esc(low.sizeLabel)} vial costs no more per ${unit}.`} Pick the smaller one if you would not use the rest soon after opening it, because an opened vial keeps for less time than a sealed one.`]);
  }
  rows.push([`Is there a discount code for ${name}?`, `Volume prices need no code: the bag takes ${percent(volume[0].bps)} off at ${volume[0].units} vials and ${percent(top.bps)} at ${top.units}. A first order can use an affiliate’s code in place of that. See <a href="/discounts">every discount</a>.`]);
  if (spellings[item.id]) rows.push([`Is ${name} the same as ${esc(spellings[item.id].split(', ')[0])}?`, `Yes. ${esc(spellings[item.id].replace(', ', ' and ').replace(/^./, letter => letter.toUpperCase()))} are other ways to write the same name. ${item.id === 'bacteriostatic-water' ? 'Check the label for 0.9% benzyl alcohol, whatever the bottle is called.' : 'The CAS number on this page is the safer thing to compare.'}`]);
  return rows;
}

const peaks = values => values.map(ion => `${signal(ion)} at m/z ${ion.mz.toFixed(2)}`);
function answers(item, facts) {
  const name = esc(inText(item)), first = esc(opening(item)), own = care(item), peptide = facts.free, storage = ' Our <a href="/reference/peptide-storage">storage guide</a> has the details.';
  if (item.id === 'bacteriostatic-water') return [
    ['How long is bacteriostatic water good for?', '28 days after it is first opened, unless its maker says otherwise. That is the limit the US pharmacy standard USP &lt;797&gt; sets for an opened container with a preservative. Unopened, it keeps until the date on its label. <a href="/reference/how-long-does-bacteriostatic-water-last">Every case in one table</a>.'],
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
  return [facts.ask, [`What is the CAS number of ${name}?`, cas], [`What mass should LC-MS show for ${name}?`, spectrum], [`Does ${name} need to be refrigerated?`, keep],
    [`Is ${name} FDA approved?`, approved(item) + ' See <a href="/reference/are-peptides-legal">what US law says about peptides</a>.'],
    [`Where can a laboratory buy ${name}?`, `Here, with an approved <a href="/lab-accounts">lab account</a>. We sell ${name} in ${esc(list(labels(item)))}, ${from(item).toLowerCase()}, and ship to US addresses. Compare any other source on the lab report, the lot and the <a href="/reference/peptide-prices">price per milligram</a>.`]];
}

// Buyers search for "BPC-157 peptide", so the heading says what the material is. NAD+ and water are not peptides.
const heading = item => ['nad', 'bacteriostatic-water'].includes(item.id) ? fullName(item) : fullName(item) + ' peptide';

// The guides that answer the next question about this material: its comparison first, then the general ones.
const compared = {pinealon: 'pinealon-vs-epitalon', epithalon: 'pinealon-vs-epitalon', 'ahk-cu': 'ahk-cu-vs-ghk-cu', 'ghk-cu': 'ahk-cu-vs-ghk-cu', 'tb-500': 'tb-500-vs-thymosin-beta-4', 'bpc-157': 'bpc-157-vs-tb-500', semax: 'semax-vs-selank', selank: 'semax-vs-selank', 'bacteriostatic-water': 'bacteriostatic-water-vs-sterile-water'};
// The blend names buyers search for, on the page of each compound those blends contain.
const blends = {'bpc-157': ['wolverine-stack', 'klow-peptide'], 'tb-500': ['wolverine-stack', 'glow-peptide'], 'ghk-cu': ['glow-peptide', 'klow-peptide'], kpv: ['klow-peptide']};
const reading = item => [compared[item.id], ...(blends[item.id] || []), ...(item.id === 'bacteriostatic-water' ? ['how-long-does-bacteriostatic-water-last'] : ['how-long-do-peptides-last']), ...(item.id === 'nad' ? ['is-nad-a-peptide'] : []), ...(['glutathione', 'semaglutide', 'tirzepatide', 'retatrutide'].includes(item.id) ? ['is-it-a-peptide'] : []), 'peptide-storage', 'peptide-coa', 'peptide-solubility', 'peptide-calculator'].filter(Boolean).slice(0, 4).map(name => guides.find(guide => guide.path === '/reference/' + name));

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
${identityBand(item, chemistry(item))}${identity(item, facts)}${documents(item, own)}${bench(item, facts)}${waterGuide(item)}${prices(item)}
<section class="lab-section lab-soft"><h2>Questions about ${esc(inText(item))}</h2>${answerGrid([...(studied.includes(item.id) ? [] : buyingAnswers(item)), ...answers(item, facts)])}</section>
<section class="lab-section"><div class="lab-heading"><h2>Guides for ${esc(inText(item))}</h2><a href="/reference">All guides</a></div>${guideList(reading(item))}</section>
<section class="lab-section"><div class="lab-heading"><h2>Next in the catalog</h2><a href="/peptides">All ${products.length} products</a></div><ul class="lab-grid">${more.map(other => card(other)).join('')}</ul></section>`;
}

// The same facts for search engines. Everything here is also written on the page.
function graph(item, path) {
  const facts = about(item), image = `${origin}/assets/lab-store/square/${item.id}.jpg`, water = item.id === 'bacteriostatic-water', name = fullName(item);
  const property = (label, value) => value ? [{'@type': 'PropertyValue', name: label, value: String(value)}] : [];
  return [{'@type': 'ProductGroup', '@id': origin + path + '#product', name, ...(facts.also.length ? {alternateName: facts.also} : {}), description: item.description, url: origin + path, productGroupID: item.id,
    image, brand: {'@type': 'Brand', name: store}, variesBy: 'https://schema.org/size',
    additionalProperty: water ? property('Contents', 'Water with 0.9% benzyl alcohol') : [...property('CAS number', facts.cas), ...property('Molecular formula', facts.formula), ...property('Average mass', facts.mass && mass(facts.mass, 2) + ' g/mol'), ...property('Sequence', facts.sequence), ...property('UNII', facts.unii)],
    hasVariant: item.variants.map(variant => ({'@type': 'Product', name: name + ' ' + variant.sizeLabel, sku: variant.id + '-' + variant.sizeLabel.replace(/\s+/g, '').toLowerCase(), size: variant.sizeLabel, image,
      description: item.description + ' For laboratory research only.', offers: {'@type': 'Offer', url: origin + path, price: variant.priceUSD.toFixed(2), priceCurrency: 'USD', seller: {'@id': origin + '/#organization'},
        eligibleRegion: {'@type': 'Country', name: 'US'}, eligibleCustomerType: 'http://purl.org/goodrelations/v1#Business', shippingDetails: delivery(variant), hasMerchantReturnPolicy: returnTerms()}}))}, crumbs(path, name, ['Peptides', '/peptides']),
    // The same questions the page shows, for search engines and assistants.
    {'@type': 'FAQPage', '@id': origin + path + '#questions', mainEntity: [...(studied.includes(item.id) ? [] : buyingAnswers(item)), ...answers(item, facts)].map(([question, answer]) => ({'@type': 'Question', name: plain(question), acceptedAnswer: {'@type': 'Answer', text: plain(answer)}}))}];
}

const short = item => {
  const values = labels(item), unit = values[0].split(' ')[1];
  return values.length > 3 ? `${parseFloat(values[0])} to ${values.at(-1)}` : values.length === 3 ? list(values.map((value, index) => index === 2 ? value : value.replace(' ' + unit, ''))) : list(values);
};
function title(item) {
  if (item.id === 'bacteriostatic-water') return `Bacteriostatic Water (Bac Water) for Sale, 3 to 30 mL`;
  if (studied.includes(item.id)) return `${item.name} Research Peptide Vials, ${short(item)}`;
  const lowest = money(Math.min(...item.variants.map(variant => variant.priceUSD)));
  if (item.id === 'epithalon') return `Epitalon (Epithalon) Peptide for Sale from ${lowest}`;
  // Search results cut a title near 70 characters, and the store name takes 17 of them.
  const kind = item.id === 'nad' ? 'for Sale' : 'Peptide for Sale', full = `${item.name} ${kind}, ${short(item)}, from ${lowest}`;
  return full.length <= 53 ? full : `${item.name} ${kind} from ${lowest}`;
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
