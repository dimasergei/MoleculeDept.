'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const make = require('../scripts/lab-store/social-cards.cjs');
const { catalog } = require('../scripts/lab-store/catalog.cjs');
const { about } = require('../scripts/lab-store/facts.cjs');
const { cards } = require('../lib/social-posts');
const writer = require('../lib/post-writer');
const outreach = require('../lib/affiliate-outreach');
const terms = require('../config/conversion.json').partner;
const products = catalog(), of = id => cards.find(row => row.id === id);
const words = card => { const row = make.content(card, products); // A large figure is read together with the line above it.
  return [[row.kicker, row.big].filter(Boolean).join(': '), row.heading, row.lead, row.body, row.panel?.value, ...(row.steps || []).flat()].filter(Boolean).join('\n'); };

test('Every card on the list is drawn as a picture Instagram takes, with nothing cut', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cards-')); t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  assert.equal(await make(out, products), cards.length); const folder = path.join(out, 'assets/lab-store/cards');
  assert.deepEqual(fs.readdirSync(folder).sort(), cards.map(row => row.id + '.jpg').sort());
  for (const card of cards) {
    const file = path.join(folder, card.id + '.jpg'), { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }), about = await sharp(file).metadata();
    assert.deepEqual([info.width, info.height, about.format, about.space], [1080, 1350, 'jpeg', 'srgb'], card.id); assert.ok(fs.statSync(file).size < 400000);
    // Around the text there is only ground: a strip of 56 on each side, and one above the line at the bottom.
    const at = (x, y) => [0, 1, 2].map(c => data[(y * info.width + x) * 3 + c]), ground = at(5, 5), plain = (x, y) => at(x, y).every((value, c) => Math.abs(value - ground[c]) < 40);
    for (let y = 0; y < info.height; y += 3) for (let i = 0; i < 56; i += 5) assert.ok(plain(i, y) && plain(info.width - 1 - i, y), card.id + ' reaches the side at ' + y);
    for (let x = 0; x < info.width; x += 3) for (const y of [20, 60, 1202, 1210, 1310, 1345]) assert.ok(plain(x, y), card.id + ' is too long');
  }
});
test('A card says only what the store says', () => {
  for (const card of cards) {
    const said = words(card), subject = writer.subjects.find(row => row.id === card.subject), facts = writer.factsFor(subject, outreach.settings({}));
    assert.deepEqual([...outreach.faults(said), ...outreach.strangers(said)], [], card.id);
    // The checks of the post writer: no word about the body or use. Its check of numbers is done below, against the data itself.
    assert.deepEqual(writer.wrongWith({ title: '', text: said, outline: [] }, 'Instagram', subject, { facts, room: 5000 }).filter(reason => !/^The number/.test(reason)), [], card.id);
    assert.equal(/semaglutide|tirzepatide|retatrutide|bacteriostatic|bac water|guarantee|certified|best|trusted|rating|stars?\b/i.test(said), false, card.id);
  }
});
test('A sentence under a number says what the number is for, and otherwise there is none', () => {
  for (const card of cards.filter(row => row.product)) { const row = make.content(card, products); assert.equal(/names it\.$/.test(row.body || ''), false, card.id); if (card.kind === 'cas') { assert.equal(row.body, undefined); assert.equal(row.panel.alone, true); } if (card.kind === 'formula') assert.match(row.body, /calculated from the formula/); }
});
test('The numbers are those of the data', () => {
  const kinds = {}; for (const card of cards.filter(row => row.product)) {
    const row = make.content(card, products), item = products.find(one => one.id === card.product), facts = about(item); kinds[card.kind] = (kinds[card.kind] || 0) + 1; assert.equal(row.heading, item.name);
    if (card.kind === 'cas') assert.equal(row.panel.value, facts.cas); if (card.kind === 'formula') assert.equal(row.panel.formula.replaceAll('_', ''), facts.formula); if (card.kind === 'mass') assert.equal(row.panel.value, facts.mass.toFixed(2)); if (card.kind === 'spectrum') assert.deepEqual(row.panel.ions, facts.ions); if (card.kind === 'name') assert.equal(row.lead.toLowerCase(), facts.what.toLowerCase() + '.');
  }
  // The two copper complexes have no single formula, so they have no card with one.
  assert.deepEqual(kinds, { name: 13, cas: 13, formula: 11, mass: 11, spectrum: 11 });
  assert.equal(make.content(of('affiliates-earn'), products).big, terms.first_order_bps / 100 + '%'); assert.equal(make.content(of('affiliates-later'), products).big, terms.repeat_order_bps / 100 + '%'); assert.equal(make.content(of('affiliates-customer'), products).big, terms.customer_discount_bps / 100 + '% off'); assert.equal(make.content(of('affiliates-link'), products).big, terms.cookie_days + ' days'); assert.equal(make.content(of('affiliates-payouts'), products).big, '$' + terms.minimum_payout_cents / 100);
  assert.match(words(of('affiliates-join')), /a verified Molecule Dept\. account, picks a code/);
});
test('When the store stops saying something, or a card has nobody to draw it, the build stops', () => {
  assert.throws(() => make.quote('pages', 'Our peptides are the best.'), /no longer says/); assert.throws(() => make.sentence(['One thing. Another.'], 'A third'), /no longer says/); assert.equal(make.sentence(['From Molecule Dept. today. Next.'], 'From'), 'From Molecule Dept. today.');
  const li = (title, words) => '<li><h3>' + title + '</h3><p>' + words + '</p></li>'; assert.deepEqual(make.steps('class="lab-steps">' + li('A', 'One. Two.') + li('B', 'One.') + li('C', 'One.') + '</ol>')[0], ['A', 'One.']); assert.throws(() => make.steps('class="lab-steps">' + li('A', 'One.') + '</ol>'), /no longer three/);
  assert.throws(() => make.content({ id: 'x', subject: 'affiliates', kind: 'x' }, products), /Nobody draws/); assert.throws(() => make.content(of('bpc-157-cas'), []), /No product/); assert.throws(() => make.art(of('bpc-157-cas'), products.map(row => ({ ...row, name: 'Peptide ü' }))), /cannot write/);
});
test('The worker needs no image tool to know the cards', () => {
  const kept = new Set(), read = file => { if (kept.has(file)) return; kept.add(file); for (const [, target] of fs.readFileSync(file, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)) { const found = ['', '.js', '.cjs', '.json'].map(end => path.resolve(path.dirname(file), target) + end).find(name => fs.statSync(name, { throwIfNoEntry: false })?.isFile()); if (found && !found.endsWith('.json')) read(found); } };
  read(path.join(__dirname, '../lib/social-posts.js')); assert.equal([...kept].some(file => /lab-store\/(?:brand|images|social-cards)\.cjs$/.test(file)), false);
});
