'use strict';

// One page for each store buyers compare us with. Our column comes from the same
// data as the rest of the site. Their column and the words are the owner's, in
// config/comparisons.json: nothing here guesses what another store does. A page
// stays out of search, the sitemap and the text files until its last cell is filled.
const pages = require('../../config/comparisons.json');
const partner = require('../../config/conversion.json').partner;
const {company, operator} = require('../../lib/lab-shell.cjs');
const {support} = require('../../config/brand.json');
const {store, origin, esc, day, outside, table, crumbs} = require('./html.cjs');
const {money, shipping, volumeText, percent} = require('./parts.cjs');

const each = item => {const row = item.variants.find(variant => variant.sizeLabel === '10 mg'); return `${money(row.priceUSD)}, or ${money(row.priceUSD / 10)} per mg`;};
const rows = [
  ['buyers', 'Who can order', () => 'Approved US laboratories and businesses, 21 or older'],
  ['company', 'Company named on the site', () => `${company.legalName}, ${company.city}, ${company.region}`],
  ['range', 'Materials in the catalog', ({products}) => String(products.length)],
  ['bpc', 'BPC-157, one 10 mg vial', ({products}) => each(products.find(item => item.id === 'bpc-157'))],
  ['tb500', 'TB-500, one 10 mg vial', ({products}) => each(products.find(item => item.id === 'tb-500'))],
  ['volume', 'Volume discount', () => `${volumeText} vials of one product`],
  ['shipping', 'US shipping', () => `${shipping.price}, or free from ${shipping.freeFrom}`],
  ['reports', 'Lab reports anyone can open', ({reports}) => `<a href="/lab-reports">${reports.length} supplier reports</a>`],
  ['lots', 'Reports matched to the lot you receive', () => 'Yes, by lot number. <a href="/lab-reports">Search the lot on your vial</a>'],
  ['identity', 'CAS number, formula and mass on the product page', () => 'Yes, each from a named source'],
  ['returns', 'Returns', () => '<a href="/refund-policy">Unopened, within 7 days of delivery</a>'],
  ['payment', 'Payment', () => 'Card, Apple Pay or Google Pay'],
  ['affiliates', 'Affiliate commission', () => `<a href="/affiliates">${percent(partner.first_order_bps)} of a first order, ${percent(partner.repeat_order_bps)} of later ones</a>`],
  ['contact', 'Contact', () => `<a href="mailto:${support}">${support}</a>`]
];
// The table every page shares, with the store named on each cell: on a phone the two
// answers stack under their question, and the name says whose answer it is.
const grid = (label, names, body) => `<div class="lab-scroll lab-compare" tabindex="0" role="region" aria-label="${esc(label)}"><table><thead><tr><td></td>${names.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${body.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((cell, at) => `<td data-store="${names[at]}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
// The questions people type with a store's name, answered from the same cells as the table.
const asked = (page, data) => {
  const {name, theirs} = page, bpc = data.products.find(item => item.id === 'bpc-157'), end = text => esc(text.trim().replace(/\.$/, '')) + '.';
  return [
    [`Who runs ${name}?`, end(theirs.company)],
    [`How much is BPC-157 at ${name}?`, `${/^\$/.test(theirs.bpc) ? 'One 10 mg vial: ' : ''}${end(theirs.bpc)} Ours is ${each(bpc)}.`],
    [`Does ${name} publish lab reports?`, end(theirs.reports)],
    [`What is the ${name} return policy?`, end(theirs.returns)]
  ].map(([question, answer]) => `<h3>${esc(question)}</h3><p>${answer}</p>`).join('');
};
// Where each answer was read, so a reader can check it. Several rows can share a page.
const read = page => {
  const pages = new Map();
  for (const [key, label] of rows) if (page.sources?.[key]) pages.set(page.sources[key], [...(pages.get(page.sources[key]) || []), label]);
  return pages.size ? `<h2>Where we read this</h2><p>Each link opens the page on ${esc(page.name)}’s own site.</p><ul>${[...pages].map(([url, labels]) => `<li>${outside(labels.join('; '), url)}</li>`).join('')}</ul>` : '';
};
const finished = page => rows.every(([key]) => page.theirs[key]?.trim()) && page.words.some(text => text.trim()) && /^\d{4}-\d\d-\d\d$/.test(page.checked);

// Links to the finished pages. A draft is linked from nowhere, so it gets none.
const others = (saved, heading, skip) => {
  const done = saved.filter(page => finished(page) && page.slug !== skip);
  return done.length ? `<h2>${heading}</h2><ul>${done.map(page => `<li><a href="/compare/${page.slug}">${esc(`${store} vs ${page.name}`)}</a></li>`).join('')}</ul>` : '';
};
const compared = (saved = pages) => others(saved, 'How we compare');
// The page that lists every finished comparison: the four answers buyers compare first, one store to a row.
// A cell is cut to its first sentence, and the store's own page carries the rest.
const brief = text => text.trim().split(/\. |; /)[0].replace(/\.$/, '');
function hub(data, saved = pages) {
  const done = saved.filter(finished);
  if (!done.length) return [];
  const path = '/compare', days = [...new Set(done.map(page => page.checked))].sort();
  const when = days.length > 1 ? `between ${day(days[0], 'long')} and ${day(days.at(-1), 'long')}` : `on ${day(days[0], 'long')}`;
  const picked = rows.filter(([key]) => ['bpc', 'tb500', 'shipping', 'reports'].includes(key));
  return [{path, title: 'Research Peptide Stores Compared: Prices and COAs', type: 'CollectionPage',
    description: `${done.length} research peptide stores next to ${store}: one 10 mg vial of BPC-157 and of TB-500, US shipping and public lab reports, with the date we checked.`,
    graph: [crumbs(path, 'Compare stores'), {'@type': 'ItemList', itemListElement: done.map((page, index) => ({'@type': 'ListItem', position: index + 1, name: `${store} vs ${page.name}`, url: origin + '/compare/' + page.slug}))}],
    body: `<section class="lab-intro"><h1>Research peptide stores compared</h1><p>We read the sites of ${done.length} stores ${when} and wrote down what each one said. Prices and policies change, so look at the store itself before you order.</p></section>
<section class="lab-section">${table('Research peptide stores compared', ['Store', ...picked.map(([, label]) => label), 'Checked'], [[esc(store), ...picked.map(([, , ours]) => ours(data)), 'Current'],
    ...done.map(page => [`<a href="/compare/${page.slug}">${esc(page.name)}</a>`, ...picked.map(([key]) => esc(brief(page.theirs[key]))), day(page.checked)])])}
<h2>How to read this table</h2><p>Each cell is the store’s own statement, cut to its first sentence. Choose a store’s name for the full comparison: who can order, volume prices, returns, payment and the page each answer came from.</p>
<p>Two guides use the same notes: <a href="/reference/peptide-prices">prices by store</a> and <a href="/reference/peptide-companies">the company behind each store</a>.</p>
<p class="lab-fine">${operator}, so read this page as ours. None of these stores wrote or approved it. Something wrong? Tell us at <a href="mailto:${support}">${support}</a> and we will correct it.</p></section>`}];
}

function comparisons(data, saved = pages) {
  return saved.map(page => {
    const path = '/compare/' + page.slug, name = `${store} vs ${page.name}`, done = finished(page), site = outside(new URL(page.site).hostname.replace(/^www\./, ''), page.site);
    return {path, title: `${page.name} vs. Us: Prices and Lab Reports`, index: done, graph: [crumbs(path, name)],
      description: `${store} and ${page.name} side by side: who can order, prices per vial, shipping, lab reports and returns, with the date we checked.`,
      body: `<section class="lab-intro"><h1>${esc(name)}</h1><p>${done ? `We checked ${site} on ${day(page.checked)}. Prices and policies change, so look at both stores before you order.` : `Draft. The ${esc(page.name)} column is empty until someone has checked ${site}. Search engines are told not to list this page.`}</p></section>
<section class="lab-section">${page.words.filter(text => text.trim()).map(text => `<p>${esc(text)}</p>`).join('')}${grid(name, [esc(store), esc(page.name)], rows.map(([key, label, ours]) => [label, ours(data), esc(page.theirs[key]?.trim() || '—')]))}${done ? `<h2>Common questions about ${esc(page.name)}</h2>${asked(page, data)}${read(page)}` : ''}
<p class="lab-fine">${operator}, so read this page as ours. ${esc(page.name)} did not write or approve it. Something wrong? Tell us at <a href="mailto:${support}">${support}</a> and we will correct it.</p>${done ? others(saved, 'Other comparisons', page.slug) : ''}</section>`};
  });
}
// What the text file for AI readers lists: the finished pages and the day each was checked.
const listedPages = (saved = pages) => saved.filter(finished).map(page => ({path: '/compare/' + page.slug, name: `${store} vs ${page.name}`, checked: page.checked}));
module.exports = {comparisons, compared, hub, listedPages, rows};
