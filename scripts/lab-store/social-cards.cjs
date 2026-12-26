'use strict';

// Cards for the store's own Instagram, 1080 by 1350, drawn when the store is built. Each shows one fact in the store's
// look, and lib/social-posts.js puts one beside a post that is about it. The list of cards is kept there, so the worker
// that posts needs no image tool, and a card on the list that cannot be drawn stops the build here.
// Every sentence is one that the store already publishes. It is looked up in its source below, and when the source no
// longer says it the build stops, so a card cannot go on saying something old.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {brand, colors, run, text, formula} = require('./brand.cjs');
const {about} = require('./facts.cjs');
const knowledge = require('../../lib/store-knowledge');
const writer = require('../../lib/post-writer');
const outreach = require('../../lib/affiliate-outreach');
const terms = require('../../config/conversion.json').partner;
const {cards} = require('../../lib/social-posts');
const size = {width: 1080, height: 1350}, edge = 72, inner = size.width - 2 * edge;
// The part of a card between the store name at the top and the line at the bottom.
const top = 190, bottom = 1188;

// ---- Words, each from its source ----
const page = name => fs.readFileSync(path.join(__dirname, name + '.cjs'), 'utf8');
function quote(name, words) { if (!page(name).includes(words)) throw Error(`The store no longer says this in ${name}.cjs, so a card may not either: ${words}`); return words; }
// The sentence of a list of facts that starts with these words. “Molecule Dept.” ends no sentence.
function sentence(lines, start) {
  const found = lines.flatMap(line => line.split(/(?<!Dept\.)(?<=\.)\s+/)).find(row => row.startsWith(start));
  if (!found) throw Error('The store no longer says this, so a card may not either: ' + start); return found;
}
// The steps to an account as the store's own page lists them, each with its first sentence, so that it stays readable on a phone.
function steps(source = page('pages')) {
  const list = /class="lab-steps">(.*?)<\/ol>/s.exec(source)?.[1] || '', rows = [...list.matchAll(/<h3>([^<]+)<\/h3><p>([^<]+)<\/p>/g)].map(([, title, words]) => [title, words.split(/(?<=\.)\s+/)[0]]);
  if (rows.length !== 3 || /[$`]/.test(rows.join())) throw Error('The steps to a lab account are no longer three plain sentences in pages.cjs'); return rows;
}
const program = () => writer.factsFor(writer.subjects.find(row => row.id === 'affiliates'), outreach.settings({}));
const opened = words => words[0].toUpperCase() + words.slice(1);
const percent = bps => bps / 100 + '%', dollars = cents => '$' + cents / 100;
// A figure stands large on a card only when the sentence below it carries the same one.
function figure(big, words) { if (!words.includes(big)) throw Error('The figure ' + big + ' is not in: ' + words); return {big, body: words}; }

const material = {
  name: ({facts}) => ({kicker: 'What it is', lead: opened(facts.what) + '.'}),
  // No page of the store says in one sentence what a CAS number is, so the number stands alone, and larger.
  cas: ({facts}) => ({kicker: 'CAS number', panel: {value: facts.cas, alone: true}}),
  formula: ({facts}) => ({kicker: 'Formula', panel: {formula: facts.formula.replace(/\d+/g, '_$&')}, body: quote('reference', 'Masses are calculated from the formula and leave out salts and water.')}),
  mass: ({facts}) => ({kicker: 'Average mass', panel: {value: facts.mass.toFixed(2), unit: 'g/mol'}, body: quote('reference', 'Molecular weight uses the natural mix of isotopes. Use it for weighing and for molar concentrations.')}),
  spectrum: ({facts}) => ({kicker: 'Calculated signals in a mass spectrum', panel: {ions: facts.ions}, body: quote('reference', 'A mass spectrometer weighs the molecules, and the laboratory compares the result with the calculated mass.')})
};
const pages = {
  'lab-reports': {
    chromatogram: () => ({kicker: 'On a lab report', heading: 'Purity', panel: {drawing: 'peaks'}, body: opened(quote('reference', 'purity is the area of the main peak divided by the area of all peaks.'))}),
    spectrum: () => ({kicker: 'On a lab report', heading: 'Identity', panel: {drawing: 'signals'}, body: quote('pages', 'Usually mass spectrometry. It checks that the measured mass fits the named material.')}),
    lot: () => ({kicker: 'On a lab report', heading: 'Lot', lead: quote('pages', 'Match the lot on the report to the lot on your vial. If they differ, the report does not describe your vial.')}),
    amount: () => ({kicker: 'On a lab report', heading: 'Amount found', lead: quote('pages', 'The milligrams the laboratory measured in the vial it received. Two figures mean two vials.')}),
    count: () => ({kicker: 'Public lab reports', big: String(knowledge.reports), body: sentence(knowledge.lines, knowledge.reports + ' lab reports are public.') + ' ' + sentence(knowledge.lines, 'They are supplier reports on supplier samples')})
  },
  'lab-accounts': {
    who: () => ({kicker: 'Lab accounts', heading: 'Who can buy', lead: sentence(knowledge.lines, 'Who can buy: ').replace('Who can buy: ', '') + ' ' + sentence(knowledge.lines, 'Buyers must be') + ' ' + sentence(knowledge.lines, 'We decline personal use.')}),
    steps: () => ({kicker: 'Lab accounts', heading: 'How to apply', steps: steps()})
  },
  affiliates: {
    earn: () => ({kicker: 'What an affiliate earns', ...figure(percent(terms.first_order_bps), sentence(program(), 'Affiliates earn '))}),
    later: () => ({kicker: 'What later orders earn', ...figure(percent(terms.repeat_order_bps), sentence(program(), 'Affiliates earn '))}),
    customer: () => ({kicker: 'What your code gives a new customer', ...figure(percent(terms.customer_discount_bps) + ' off', sentence(program(), 'A new customer gets '))}),
    join: () => ({kicker: 'How to join', heading: 'Free to join', lead: sentence(program(), 'Joining is free') + ' ' + sentence(program(), 'An affiliate needs a verified')}),
    open: () => ({kicker: 'What an affiliate says openly', lead: sentence(program(), 'Affiliates must say that they earn a commission.')}),
    payouts: () => ({kicker: 'Payouts', ...figure(dollars(terms.minimum_payout_cents), sentence(program(), 'Payouts are monthly from '))}),
    link: () => ({kicker: 'How long a link counts', ...figure(terms.cookie_days + ' days', sentence(program(), 'An order counts when a new customer'))}),
    who: () => ({kicker: 'Who can join', lead: sentence(program(), 'Affiliates must be 21 or older.') + ' ' + sentence(program(), 'There is no waiting list')}),
    base: () => ({kicker: 'What the commission leaves out', lead: sentence(program(), 'Shipping, tax, points')}),
    ready: () => ({kicker: 'When commission is ready', lead: sentence(program(), 'Commission from a delivered order')})
  }
};
// What stands on one card, as words.
function content(card, products) {
  if (card.product) {
    const item = products.find(row => row.id === card.product); if (!item) throw Error('No product for the card ' + card.id);
    return {ground: 'yellow', number: 'No. ' + String(item.number).padStart(2, '0'), heading: item.name, ...material[card.kind]({facts: about(item)})};
  }
  const draw = pages[card.subject]?.[card.kind]; if (!draw) throw Error('Nobody draws the card ' + card.id);
  return {ground: card.subject === 'affiliates' ? 'ink' : 'white', ...(card.subject === 'affiliates' ? {number: 'Affiliates'} : {}), ...draw()};
}

// ---- Drawing ----
// The outlines of the store font hold plain letters only. A sign it does not have would come out as a question mark.
const letters = value => {const plain = value.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/−/g, '-'); if (/[^\x20-\x7e]/.test(plain)) throw Error('The store font cannot write: ' + value); return plain;};
const line = (value, options) => text(letters(value), {tracking: options.weight === 'bold' ? -.04 : -.01, ...options});
function wrap(value, {weight, size: letter, max}) {
  const rows = [], width = words => run(words, weight, letter, weight === 'bold' ? -.04 : -.01).width;
  for (const word of letters(value).split(' ')) {const longer = rows.length ? rows.at(-1) + ' ' + word : word; if (rows.length && width(longer) <= max) rows[rows.length - 1] = longer; else rows.push(word);}
  return rows.every(row => width(row) <= max) ? rows : null;
}
// The same number of lines, a little narrower, when the last one would hold a single word.
function even(value, options) {
  const rows = wrap(value, options); if (!rows || rows.length < 2 || rows.at(-1).includes(' ')) return rows;
  for (let max = options.max - 20; max > options.max * .7; max -= 20) {const tighter = wrap(value, {...options, max}); if (tighter?.length === rows.length && tighter.at(-1).includes(' ')) return tighter;}
  return rows;
}
// The largest letters, between two sizes, with which the words fit into a box.
function block(value, {weight = 'medium', from, to, left = edge, y, max = inner, height, fill, leading = 1.3}) {
  for (let letter = from; letter >= to; letter -= 2) {
    const rows = even(value, {weight, size: letter, max}); if (!rows || rows.length * letter * leading > height) continue;
    return {bottom: y + rows.length * letter * leading, svg: rows.map((row, i) => line(row, {weight, size: letter, left, baseline: y + letter * (.86 + i * leading), fill}).svg).join('')};
  }
  throw Error('Too much text for a card: ' + value);
}
// Drawings that explain a word. They show no measured data, and say so.
const bell = (x, middle, width, height) => height * Math.exp(-((x - middle) ** 2) / (2 * width ** 2));
function drawing(kind, box) {
  const base = box.y + box.height - 96, left = box.x + 48, right = box.x + box.width - 48, note = line('A drawing, not a result.', {size: 32, left, baseline: box.y + box.height - 34, fill: colors.white}).svg, axis = `<path d="M${left} ${base}H${right}" stroke="#fff" stroke-width="4"/>`;
  const label = (value, at, y) => {const width = line(value, {size: 32, left: 0, baseline: 0, fill: ''}).width; return line(value, {size: 32, left: at - width / 2, baseline: y, fill: colors.white}).svg;};
  if (kind === 'signals') return axis + [[.24, .42], [.52, .86], [.78, .3]].map(([at, height]) => {const x = left + (right - left) * at; return `<path d="M${x} ${base}V${base - (box.height - 190) * height}" stroke="${colors.yellow}" stroke-width="12"/>`;}).join('') + label('Measured mass', left + (right - left) * .52, box.y + 62) + note;
  const at = share => left + (right - left) * share, tall = box.height - 200, small = [[.2, 14, .1], [.33, 12, .07], [.78, 14, .12]], main = [.55, 17, 1];
  const curve = (peaks, from, to) => {let d = `M${from} ${base}`; for (let x = from; x <= to; x += 2) d += `L${x} ${(base - peaks.reduce((sum, [middle, width, height]) => sum + bell(x, at(middle), width, height * tall), 0)).toFixed(1)}`; return d + `L${to} ${base}Z`;};
  return `<path fill="#fff" d="${curve(small, left, right)}"/><path fill="${colors.yellow}" d="${curve([main], at(.55) - 80, at(.55) + 80)}"/>` + axis + label('Main peak', at(.55), box.y + 62) + label('Other peak', at(.26), base - tall * .2) + label('Other peak', at(.8), base - tall * .2) + note;
}
function panel(row, box, fill, ink) {
  const middle = box.y + box.height / 2, frame = `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="${fill}"/>`, max = box.width - 96, left = box.x + 48;
  if (row.drawing) return frame + drawing(row.drawing, box);
  if (row.formula) return frame + formula(row.formula, {size: 118, left, baseline: middle + 26, max, fill: ink, tracking: .02});
  if (row.ions) return frame + row.ions.map(({charge, mz}, i) => {
    const y = box.y + box.height * (i + .5) / row.ions.length + 26, name = line('[M+' + (charge === 1 ? '' : charge) + 'H]', {size: 60, left, baseline: y, fill: colors.white});
    return name.svg + line((charge === 1 ? '' : charge) + '+', {size: 36, left: left + name.width + 4, baseline: y - 28, fill: colors.white}).svg + line('m/z ' + mz.toFixed(2), {weight: 'bold', size: 76, left: box.x + box.width - 48, baseline: y, fill: ink, end: true}).svg;
  }).join('');
  // As wide as the box allows, in the middle of it.
  if (row.alone) {const at = {weight: 'bold', fill: ink}, wide = line(row.value, {...at, size: 240, left: 0, baseline: 0}).width, letter = 240 * Math.min(1, (box.width - 80) / wide); return frame + line(row.value, {...at, size: letter, left: box.x + (box.width - wide * letter / 240) / 2, baseline: middle + letter * .35}).svg;}
  const unit = row.unit ? line(row.unit, {size: 56, left: 0, baseline: 0, fill: ink}).width + 24 : 0, value = line(row.value, {weight: 'bold', size: 150, left, baseline: middle + 50, max: max - unit, fill: ink});
  return frame + value.svg + (row.unit ? line(row.unit, {size: 56, left: left + value.width + 24, baseline: middle + 50, fill: ink}).svg : '');
}
function art(card, products) {
  const row = content(card, products), ground = {yellow: colors.yellow, ink: colors.ink, white: colors.white}[row.ground], fill = row.ground === 'ink' ? colors.white : colors.ink, strong = row.ground === 'ink' ? colors.yellow : colors.ink;
  const parts = [`<rect width="100%" height="100%" fill="${ground}"/>`, line(brand.name, {weight: 'bold', size: 56, left: edge, baseline: 122, fill: strong}).svg];
  if (row.number) {
    const tag = line(row.number, {weight: 'bold', size: 38, left: size.width - edge - 22, baseline: 118, fill: row.ground === 'ink' ? colors.ink : colors.yellow, end: true});
    parts.push(`<rect x="${size.width - edge - tag.width - 44}" y="74" width="${tag.width + 44}" height="64" fill="${strong}"/>`, tag.svg);
  } else parts.push(`<rect x="${size.width - edge - 64}" y="74" width="64" height="64" fill="${colors.yellow}"/>`);
  const kicker = block(row.kicker, {from: 48, to: 40, y: top + 40, height: 130, fill}); parts.push(kicker.svg); let y = kicker.bottom + 14;
  if (row.heading) {const name = block(row.heading, {weight: 'bold', from: row.steps ? 150 : 190, to: 84, y, height: 260, fill: strong, leading: 1.04}); parts.push(name.svg); y = name.bottom + 34;}
  if (row.big) {const value = line(row.big, {weight: 'bold', size: 400, tracking: -.05, left: edge - 8, baseline: y + 330, max: inner + 8, fill: strong}); parts.push(value.svg); y += 420;}
  if (row.panel) {const height = row.panel.drawing ? 480 : row.panel.alone ? bottom - y - 40 : row.panel.ions?.length === 3 ? 360 : 280; parts.push(panel(row.panel, {x: edge, y, width: inner, height}, colors.ink, colors.yellow)); y += height + 44;}
  if (row.steps) for (const [i, [title, words]] of row.steps.entries()) {
    parts.push(`<rect x="${edge}" y="${y}" width="84" height="84" fill="${colors.yellow}"/>`, line(String(i + 1), {weight: 'bold', size: 58, left: edge + 27, baseline: y + 62, fill: colors.ink}).svg);
    const head = block(title, {weight: 'bold', from: 58, to: 50, left: edge + 120, max: inner - 120, y, height: 80, fill: strong}), rest = block(words, {from: 44, to: 38, left: edge + 120, max: inner - 120, y: head.bottom, height: 170, fill}); parts.push(head.svg, rest.svg); y = rest.bottom + 30;
    if (rest.bottom > bottom) throw Error('Too much text for a card: ' + card.id);
  }
  if (row.lead) parts.push(block(row.lead, {weight: 'bold', from: row.heading ? 92 : 104, to: 50, y: row.heading ? y : y + 20, height: bottom - y - 20, fill, leading: 1.16}).svg);
  if (row.body) parts.push(block(row.body, {from: 54, to: 40, y, height: bottom - y, fill}).svg);
  parts.push(`<path d="M${edge} 1220H${size.width - edge}" stroke="${strong}" stroke-width="4"/>`, line(quote('images', 'For laboratory research only.'), {size: 36, left: edge, baseline: 1284, fill}).svg, line(new URL(brand.origin).hostname.replace(/^www\./, ''), {weight: 'bold', size: 38, left: size.width - edge, baseline: 1284, fill: strong, end: true}).svg);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}">${parts.join('')}</svg>`;
}
const jpeg = svg => sharp(Buffer.from(svg)).flatten({background: colors.white}).jpeg({quality: 80, mozjpeg: true, chromaSubsampling: '4:4:4'}).toBuffer();
// Every card on the list, at the address the posts give to Instagram.
module.exports = async function socialCards(out, products) {
  const folder = path.join(out, 'assets/lab-store/cards'); fs.mkdirSync(folder, {recursive: true});
  for (const card of cards) fs.writeFileSync(path.join(folder, card.id + '.jpg'), await jpeg(art(card, products)));
  return cards.length;
};
Object.assign(module.exports, {content, art, quote, sentence, steps, size});
