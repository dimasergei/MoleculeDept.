'use strict';

// Pieces more than one page shows: the vial, the product card, the lot lookup,
// the table of lab reports and the words for the savings.
const checkout = require('../../config/checkout.json');
const {countryRates} = require('../../lib/delivery-options');
const {config: {volume, monthly}} = require('../../lib/savings');
const {esc, list, day} = require('./html.cjs');

const money = value => '$' + value.toFixed(2);
// The one service checkout uses, and the order total from which it is free.
const shipping = {price: money(countryRates('US').economy / 100), freeFrom: '$' + checkout.free_shipping_threshold_cents / 100};
const percent = bps => bps / 100 + '%';
// The label text. Digits after "_" are subscripts, and a sequence reads as one line.
const isFormula = item => item.code.some(row => row.includes('_')), isNamed = item => item.id === 'tb-500';
const code = item => esc(isFormula(item) && item.shelf === 'Peptides' ? item.code.join('') : item.code.join(' ')).replace(/_(\d+)/g, '<sub>$1</sub>');
const catalogNumber = item => 'No. ' + String(item.number).padStart(2, '0');
const fullName = item => item.heading || item.name;
// A generic name takes no capital inside a sentence. Semax or BPC-157 keeps its own.
const generic = new Set(['semaglutide', 'tirzepatide', 'retatrutide', 'glutathione', 'bacteriostatic-water']);
const inText = item => generic.has(item.id) ? fullName(item).toLowerCase() : fullName(item);
const opening = item => {const name = inText(item); return name[0].toUpperCase() + name.slice(1);};
const labels = item => item.variants.map(variant => variant.sizeLabel);
const sizes = item => item.variants.length > 3 ? `${labels(item)[0]} to ${labels(item).at(-1)}` : labels(item).join(', ');
const from = product => (product.variants.length > 1 ? 'From ' : '') + money(Math.min(...product.variants.map(variant => variant.priceUSD)));
// What a milligram costs at the best size. It is the figure a buyer compares
// across stores, and the one an assistant is asked for; the vials differ in
// size, so the sticker price alone says nothing about value.
const perMg = product => {
  const rates = product.variants.map(variant => {
    const mg = /^([\d.]+) mg$/.exec(variant.sizeLabel);
    return mg && variant.priceUSD > 0 ? {rate: variant.priceUSD / Number(mg[1]), size: variant.sizeLabel} : null;
  }).filter(row => row && isFinite(row.rate));
  if (!rates.length) return '';
  const best = rates.reduce((low, row) => (row.rate < low.rate ? row : low));
  const price = best.rate < 0.1 ? '$' + best.rate.toFixed(3) : money(best.rate);
  return price + ' per mg' + (rates.length > 1 ? ' at ' + best.size : '');
};

// The browser takes the smallest copy that is sharp enough for the width given.
const copies = image => `${image.replace('.webp', '-s.webp')} 160w, ${image.replace('.webp', '-m.webp')} 400w, ${image} 600w`;
const vial = (item, {variant = item.variants[0], width = '', attrs = '', moves = true} = {}) =>
  `<img src="${variant.image}"${width && ` srcset="${copies(variant.image)}" sizes="${width}"`} alt="${esc(fullName(item))} vial, ${esc(variant.sizeLabel)}" width="600" height="1200"${moves ? ` style="view-transition-name:vial-${item.id}"` : ''}${attrs}>`;
const card = (item, eager, every) => `<li class="lab-card"><a href="/product/${item.id}"><span class="lab-stage">${(every ? item.variants : [item.variants[0]]).map((variant, index) => vial(item, {variant, moves: !index, attrs: eager ? '' : ' loading="lazy"',
  width: '(max-width:560px) 28vw,(max-width:1100px) 20vw,190px'})).join('')}</span>
<span class="lab-card-name">${esc(item.name)}</span><span>${esc(sizes(item))}</span><span class="lab-card-price">${from(item)}${perMg(item) ? `<small>${perMg(item)}</small>` : ''}</span></a></li>`;
const lookup = heading => `<form class="lab-lookup" action="/lab-reports" method="get" role="search">
<${heading}>Look up a lot</${heading}><p>Enter the lot or report number printed on a certificate.</p>
<div><label class="lab-sr" for="lot">Lot or report number</label><input id="lot" name="lot" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="80" required placeholder="Lot or report number"><button class="lab-button">Find report</button></div></form>`;
const guideList = rows => `<ul class="lab-guides">${rows.map(({path, heading, card: text}) => `<li><a href="${path}"><strong>${heading}</strong><span>${text}</span></a></li>`).join('')}</ul>`;

const answerGrid = rows => `<div class="lab-answers">${rows.map(([question, answer]) => `<div><h3>${question}</h3><p>${answer}</p></div>`).join('')}</div>`;
// The table of lab reports as a file, for anyone who wants to work with the figures.
const reportFile = '/downloads/peptide-lab-reports.csv';

// Figures stand exactly as the laboratory printed them. Two values mean two vials.
const measured = (values, unit) => values.length ? values.map(value => value + unit).join(', ') : 'Not stated';
function reportTable(reports, named) {
  const cell = (at, label, content, tag = 'td') => `<${tag}${tag === 'th' ? ' scope="row"' : ''} data-at="${at}"${label && ` data-label="${label}"`}>${content}</${tag}>`;
  return `<div class="lab-table"><table><thead><tr>${[...(named ? ['Product'] : []), 'Size', 'HPLC purity', 'Amount found', 'Laboratory', 'Lot', 'Report', 'Date'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${reports.map(report =>
    `<tr data-product="${report.product}" data-find="${esc([report.lot, report.report, report.name].filter(Boolean).join('|').toLowerCase())}">${named ? cell('name', '', `<a href="/product/${report.product}">${esc(report.name)}</a>`, 'th') : ''}${cell('size', '', esc(report.size), named ? 'td' : 'th')}${
      cell('purity', 'Purity', measured(report.purity, '%'))}${cell('amount', 'Found', measured(report.content, ' mg'))}${cell('lab', '', esc(report.lab))}${cell('lot', 'Lot', esc(report.lot || 'not printed'))}${
      cell('report', '', `<a href="${esc(report.url)}" rel="noopener nofollow" target="_blank">${esc(report.report && report.report.length <= 22 ? report.report : 'View report')}<span class="lab-sr"> (opens the report${report.report ? ' ' + esc(report.report) : ''})</span></a>`)}${cell('date', '', day(report.date))}</tr>`).join('')}</tbody></table></div>`;
}

// Every place that names the savings uses these words.
const volumeText = list(volume.map(tier => `${percent(tier.bps)} on ${tier.units} or more`));
const savingsText = `Buyers save ${volumeText} units of one product, or ${percent(monthly.bps)} on a monthly order they can skip or cancel at any time.`;
// Reports are matched to the vials by lot number, as the owner confirmed on 26 December 2026.
// A few laboratories print no lot, so the count is of the reports that carry one.
const lotted = reports => reports.filter(report => report.lot).length;
const matched = (reports, where = 'on our <a href="/lab-reports">lab reports page</a>') => `Our reports are matched by lot number: look up the lot on your vial ${where}. ${lotted(reports)} of the ${reports.length} reports print a lot.`;
module.exports = {lotted, matched, perMg, sizes, money, shipping, percent, isFormula, isNamed, code, catalogNumber, fullName, inText, opening, labels, from, vial, card, lookup, guideList, answerGrid, reportFile, reportTable, volumeText, savingsText};
