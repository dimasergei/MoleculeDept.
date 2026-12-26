'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {JSDOM} = require('jsdom');
const scope = require('../config/storefront-scope.json');
const {catalog, reports} = require('../scripts/lab-store/catalog.cjs');
const {build} = require('../scripts/lab-store/pages.cjs');
const {site, siteKeys} = require('../scripts/lab-store/publish.cjs');
const {policies} = require('../scripts/lab-store/policies.cjs');
const {chemistry, chain, average, monoisotopic, ions} = require('../scripts/lab-store/chemistry.cjs');
const {about} = require('../scripts/lab-store/facts.cjs');
const {tidy} = require('../scripts/lab-store/html.cjs');
const dates = require('../scripts/lab-store/dates.cjs');
const esbuild = require('esbuild');
const {pathToRegexp, compile} = require('path-to-regexp');
const routes = require('../scripts/lab-store/routes.cjs');
const {rebrand} = require('../scripts/lab-store/brand.cjs');
const brand = require('../config/brand.json');
const root = path.resolve(__dirname, '..');
// A build in progress holds the earlier table in the working copy. Check the committed one.
const vercel = JSON.parse(execFileSync('git', ['show', ':vercel.json'], {cwd: root, encoding: 'utf8', maxBuffer: 1 << 25}));

const products = catalog(), files = reports();
const bare = {head: ''};
// The catalog, guides and store pages, and then the whole site with policies, account and payment pages.
const pages = build({products, reports: files, assets: bare});
const all = site({products, reports: files, assets: bare, own: {account: bare, partner: bare, pay: bare}});
const legacy = routes.readLegacy();
const current = new Set(Object.values(scope.products).flat());

test('the catalog holds only the current vials, with Bac Water as one listing in three sizes', () => {
  assert.equal(products.length, 17);
  assert.deepEqual([...new Set(products.flatMap(product => product.variants.map(variant => variant.id)))].sort(), [...current].sort());
  const water = products.find(product => product.id === 'bacteriostatic-water');
  assert.equal(water.name, 'Bac Water');
  assert.deepEqual(water.variants.map(({id, sizeLabel, priceUSD}) => [id, sizeLabel, priceUSD]), [['bac-3', '3 mL', 9.08], ['bac-10', '10 mL', 13.99], ['bacteriostatic-water', '30 mL', 14.95]]);
  assert(files.length > 0);
  for (const report of files) assert(products.some(product => product.id === report.product), report.product);
});

test('page text has no human-use guidance, retired product or old name', () => {
  // "Injectable" and "sterile" are matched too: neither may describe a research vial.
  const guidance = /\b(?:inject\w*|subcutaneous\w*|dos(?:e|es|ing|age)|reconstitut\w+|weight loss|appetite|fat loss|anti-?aging|collagen|heal(?:s|ing)?|tanning|syringes?|microdos\w*|per (?:spray|capsule)|therap\w+|treat(?:s|ment)?)\b/i;
  const retired = /\bPure\b|\bRecon\b|nasal|capsules?|\bpens?\b|serum|cream|Canad/i;
  const catalogPages = new Set(pages.map(page => page.path));
  for (const page of all) {
    const dom = new JSDOM(page.html), doc = dom.window.document;
    for (const node of doc.querySelectorAll('script,style')) node.remove();
    const text = doc.title + ' ' + doc.querySelector('meta[name="description"]').content + ' ' + doc.body.textContent.replace('We do not give advice on human use, dosing or preparation.', '');
    // The policies have to name what they forbid.
    if (catalogPages.has(page.path)) assert.doesNotMatch(text, guidance, page.path);
    // One store we compare with has the retired name inside its own full name.
    assert.doesNotMatch(text.replaceAll('Pure Health Peptides', 'another store'), retired, page.path);
    // Two sets of terms still explain what happens to memberships already paid for.
    if (!['/commercial-terms', '/partner-terms'].includes(page.path)) assert.doesNotMatch(text, /membership/i, page.path);
    assert.match(text, /Not for human or animal use/, page.path);
    assert.equal(doc.querySelectorAll('h1').length, 1, page.path);
    dom.window.close();
  }
});

test('labels print a unique number and a sequence or formula that matches the material', () => {
  assert.equal(new Set(products.map(product => product.number)).size, products.length);
  const code = Object.fromEntries(products.map(product => [product.id, product.code.join('')]));
  for (const [id, residues] of Object.entries({'bpc-157': 15, 'll-37': 37, 'semax': 7, 'selank': 7, 'pinealon': 3, 'epithalon': 4, 'mots-c': 16}))
    assert.match(code[id], new RegExp(`^[ACDEFGHIKLMNPQRSTVWY]{${residues}}$`), id);
  const mass = {C: 12.011, H: 1.008, N: 14.007, O: 15.999, P: 30.974, S: 32.06};
  const weigh = formula => [...formula.matchAll(/([A-Z])(?:_(\d+))?/g)].reduce((sum, [, atom, count]) => sum + mass[atom] * (count || 1), 0);
  for (const [id, weight] of Object.entries({nad: 663.4, glutathione: 307.3, semaglutide: 4113.6, tirzepatide: 4813.5, retatrutide: 4731.3}))
    assert(Math.abs(weigh(code[id]) - weight) < .5, id + ' ' + weigh(code[id]));
  const photos = products.flatMap(product => product.variants.map(variant => variant.image));
  assert.equal(new Set(photos).size, photos.length);
});

test('the earlier name is replaced in shown text and left alone in code and other names', () => {
  assert.equal(rebrand('New to Pure? Contact Pure Labs. PURE'), `New to ${brand.name}? Contact ${brand.name} ${brand.name}`);
  for (const kept of ['class="pure-search"', 'Pure WHITE', 'PURE_MODE', '/PURE/file', 'window.PureFunnel']) assert.equal(rebrand(kept), kept);
});

test('structured data never claims a rating or stock that the site cannot show', () => {
  for (const page of all) assert.doesNotMatch(page.html, /aggregateRating|"Review"|InStock/, page.path);
});

test('the committed route table is the one the build publishes', () => {
  const expected = routes.transform(legacy, {pages: all.map(page => page.path), products: products.map(product => product.id), listed: all.filter(page => page.index).map(page => page.path)});
  assert.deepEqual(vercel, JSON.parse(JSON.stringify(expected)));
});

test('payment, sign-in, plan and API behavior keeps its routes, schedules and headers', () => {
  for (const key of Object.keys(legacy)) if (!['redirects', 'rewrites', 'headers'].includes(key)) assert.deepEqual(vercel[key], legacy[key], key);
  const rewrites = new Set(vercel.rewrites.map(row => row.source)), redirects = new Map(vercel.redirects.map(row => [row.source, row.destination]));
  for (const row of legacy.rewrites.filter(row => row.destination.startsWith('/api/') && !row.destination.includes('?catalog_view=') || /^\/(?:account|my-account)/.test(row.source)))
    assert(rewrites.has(row.source) || redirects.has(row.source), row.source);
  for (const route of ['/account', '/account/:path*', '/subscriptions', '/checkout', '/track-order']) assert(rewrites.has(route), route);
  for (const [source, destination] of redirects) {
    assert.notEqual(source, destination);
    assert(!redirects.has(destination.replace(/[?#].*$/, '')), 'Redirect chain from ' + source);
    if (!/[:]/.test(source)) assert(!rewrites.has(source), source);
  }
  assert(rewrites.has('/pay'));
  for (const old of ['/monthly-orders', '/subscribe-and-save']) assert.equal(redirects.get(old), '/subscriptions');
  const guard = vercel.headers.find(row => row.source === '/pay').headers.find(row => row.key === 'Content-Security-Policy');
  assert.match(guard.value, /frame-ancestors 'none'/);
});

// The host's own order: redirects first, then the page table.
const rules = Object.fromEntries(['redirects', 'rewrites', 'headers'].map(kind => [kind, vercel[kind].map(row => {
  const keys = [];
  return {...row, keys, match: pathToRegexp(row.source, keys, {strict: true, sensitive: true})};
})]));
function land(route) {
  const row = rules.redirects.find(row => !row.has && row.match.test(route));
  if (!row) return route;
  const found = row.match.exec(route), [target, ...rest] = row.destination.split(/(?=[?#])/);
  return compile(target, {validate: false})(Object.fromEntries(row.keys.map((key, index) => [key.name, /[*+]/.test(key.modifier) ? found[index + 1]?.split('/') : found[index + 1]]))) + rest.join('');
}
const answers = route => rules.rewrites.some(row => row.match.test(route));

test('every address of the earlier store reaches a page that exists in one step', () => {
  const addresses = new Set([...legacy.redirects, ...legacy.rewrites].filter(row => !row.has && !/[:(*]/.test(row.source)).map(row => row.source));
  assert(addresses.size > 900);
  for (const address of addresses) {
    const target = land(address).replace(/[?#].*$/, '');
    assert.equal(land(target), target, 'Two steps from ' + address);
    if (target !== address) assert(answers(target), `${address} leads to ${target}`);
  }
  for (const [address, target] of Object.entries({'/product/glow': '/peptides', '/product/cagrilintide': '/peptides', '/product/bac-3': '/product/bacteriostatic-water', '/ca/product/kpv': '/product/kpv', '/product/kpv/': '/product/kpv',
    '/product/kpv.html': '/product/kpv', '/reference/peptide-coa/': '/reference/peptide-coa', '/gift-cards': '/account', '/account/stack': '/subscriptions', '/my-account/subscriptions': '/subscriptions', '/my-account/purchases': '/account/purchases', '/guides/bacteriostatic-water-and-research-diluents': '/reference/bacteriostatic-water-vs-sterile-water'}))
    assert.equal(land(address), target, address);
  // An address nobody ever used is an honest 404.
  for (const address of ['/product/unheard-of', '/reference/unheard-of', '/unheard-of']) assert(land(address) === address && !answers(address), address);
});

test('no page can be framed or guessed at, and private pages are never stored or indexed', () => {
  const headers = route => Object.assign({}, ...rules.headers.filter(row => !row.has && row.match.test(route)).map(row => Object.fromEntries(row.headers.map(({key, value}) => [key, value]))));
  for (const page of all.filter(page => page.path !== '/404')) {
    const sent = headers(page.path);
    assert.equal(sent['X-Content-Type-Options'], 'nosniff', page.path);
    assert.match(sent['Content-Security-Policy'], /frame-ancestors '(?:self|none)'/, page.path);
    assert.equal(/noindex/.test(sent['X-Robots-Tag'] || '') && page.index, false, page.path);
    if (/^\/(?:pay|account)/.test(page.path)) assert(sent['Cache-Control'] === 'no-store' && sent['X-Robots-Tag'] === 'noindex' && !page.index, page.path);
  }
});

test('every build starts from the earlier route table and ends with the current storefront', () => {
  assert.match(require('../package.json').scripts.prebuild, /^node scripts\/lab-store\/routes\.cjs --restore && /);
  const integration = fs.readFileSync(path.join(root, 'scripts/integrate-nextzy-storefront.cjs'), 'utf8');
  const steps = [...integration.matchAll(/\.then\(\(\)=>require\('([^']+)'\)/g)].map(row => row[1]);
  assert.equal(steps.at(-1), './lab-store/publish.cjs');
});

test('the gift and review migrations name the triggers that are installed', () => {
  const dir = path.join(root, 'supabase/migrations');
  for (const name of ['20261224090000_stop_first_order_solution_gift.sql', '20261224110000_stop_review_invitations.sql']) {
    const trigger = /drop trigger if exists (\w+) on (public\.\w+)/.exec(fs.readFileSync(path.join(dir, name), 'utf8'));
    const earlier = fs.readdirSync(dir).filter(file => file < name).map(file => fs.readFileSync(path.join(dir, file), 'utf8')).join('\n');
    assert.match(earlier, new RegExp(`create trigger ${trigger[1]}\\b[\\s\\S]{0,120}on ${trigger[2]}`));
  }
});

test('the residue and atom counts give the published average mass of each material', () => {
  // Masses from the usual references for each compound, to one decimal place.
  const known = {'bpc-157': 1419.5, kpv: 342.4, 'll-37': 4493.3, semax: 813.9, selank: 751.9, pinealon: 418.4, epithalon: 390.4, 'mots-c': 2174.6,
    nad: 663.4, glutathione: 307.3, semaglutide: 4113.6, tirzepatide: 4813.5, retatrutide: 4731.3};
  for (const [id, mass] of Object.entries(known)) {
    const found = chemistry(products.find(product => product.id === id)).mass;
    assert(Math.abs(found - mass) < .25, `${id}: ${found}`);
  }
});

test('pages, contact details and search files use the current address only', () => {
  const origin = new URL(brand.origin);
  assert.equal(origin.protocol, 'https:');
  assert(brand.support.endsWith('@' + origin.host.replace(/^www\./, '')));
  for (const page of all) {
    const doc = new JSDOM(page.html).window.document;
    for (const address of brand.earlierOrigins) assert(!page.html.includes(address + '/') && !page.html.includes(address + '"'), page.path);
    if (page.index) assert.equal(doc.querySelector('link[rel="canonical"]').href, brand.origin + (page.path === '/' ? '/' : page.path));
  }
  assert.equal(rebrand('Sitemap: https://getpurelabs.com/sitemap.xml'), `Sitemap: ${brand.origin}/sitemap.xml`);
  assert.equal(rebrand('support@getpurelabs.com'), brand.support);
});

test('the privacy policy describes the measurement that runs', () => {
  const privacy = policies['privacy-policy'].body;
  assert.match(privacy, /Vercel Web Analytics/);
  assert.match(privacy, /up to 30 days/);
  assert.match(privacy, /Global Privacy Control/);
  assert.doesNotMatch(privacy, /Merchant Center|targeted content/);
  assert.equal(/Google Ads/.test(privacy), Boolean(require('../config/measurement.json').googleAdsId));
  const analytics = Boolean(require('../config/measurement.json').googleAnalyticsId);
  assert.equal(/Google Analytics uses cookies|cookies named _ga/.test(privacy), analytics);
  assert.equal(/Google Analytics/.test(policies['privacy-choices'].body), analytics);
});

async function visit(address, {gpc = false, choice, stored, analytics = '', referrer} = {}) {
  const code = (await esbuild.build({entryPoints: [path.join(root, 'scripts/lab-store/client/measure.js')], bundle: true, write: false, format: 'iife', define: {GOOGLE_ANALYTICS_ID: JSON.stringify(analytics), GOOGLE_ADS_ID: '""', GOOGLE_ADS_LABEL: '""'}})).outputFiles[0].text;
  const {window} = new JSDOM('<input type="checkbox" data-measure-choice><p data-measure-status></p>', {url: address, referrer, runScripts: 'outside-only'});
  Object.defineProperty(window.navigator, 'globalPrivacyControl', {value: gpc});
  if (choice) window.localStorage.setItem('lab-measure', choice);
  if (stored) window.localStorage.setItem('lab-source', stored);
  window.eval(code);
  return window;
}
const tagged = brand.origin + '/product/kpv?utm_source=google&utm_medium=cpc&gclid=a1&lot=SECRET#x';

test('visit measurement keeps campaign names, drops the rest and reports store events', async () => {
  const window = await visit(tagged);
  assert.equal(window.document.querySelectorAll('script[src="/_vercel/insights/script.js"]').length, 1);
  assert.equal(window.document.querySelectorAll('script[src*="google"]').length, 0);
  const send = window.vaq.find(row => row[0] === 'beforeSend')[1];
  assert.equal(send({url: tagged}).url, brand.origin + '/product/kpv?utm_source=google&utm_medium=cpc');
  const {at, ...saved} = JSON.parse(window.localStorage.getItem('lab-source'));
  assert.deepEqual(saved, {source: 'google', medium: 'cpc', campaign: '', click: 'a1', page: '/product/kpv'});
  assert(Date.now() - at < 60000);
  window.dispatchEvent(new window.CustomEvent('lab:event', {detail: {name: 'Bag opened'}}));
  assert.equal(window.vaq.at(-1)[1].name, 'Bag opened');
});

test('Google Analytics gets a clean address, the four actions and no cookies where consent is needed', async () => {
  const analytics = 'G-TEST123', window = await visit(tagged, {analytics, referrer: brand.origin + '/lab-reports?lot=SECRET'}), sent = () => window.dataLayer.map(row => [...row]);
  assert.equal(window.document.querySelectorAll('script[src="https://www.googletagmanager.com/gtag/js?id=G-TEST123"]').length, 1);
  const [strict, normal] = sent().filter(row => row[0] === 'consent').map(row => row[2]);
  assert(['FR', 'GB', 'CH', 'CA-QC'].every(place => strict.region.includes(place)));
  assert.equal(strict.analytics_storage, 'denied');
  assert.equal(normal.analytics_storage, 'granted');
  for (const rule of [strict, normal]) for (const name of ['ad_storage', 'ad_user_data', 'ad_personalization']) assert.equal(rule[name], 'denied');
  assert.deepEqual({...sent().find(row => row[0] === 'set')[1]}, {page_location: brand.origin + '/product/kpv?utm_source=google&utm_medium=cpc', page_referrer: brand.origin + '/lab-reports'});
  for (const [name, data] of [['Added to bag', {product: 'KPV', size: '10mg'}], ['Bag opened'], ['Lab application started'], ['Lab application sent'], ['Other']]) window.dispatchEvent(new window.CustomEvent('lab:event', {detail: {name, data}}));
  const events = Array.from(sent()).filter(row => row[0] === 'event');
  assert.deepEqual([...events.map(row => row[1])], ['add_to_cart', 'view_cart', 'lab_application_start', 'generate_lead']);
  assert.equal(JSON.stringify(events[0][2]), JSON.stringify({send_to: analytics, items: [{item_name: 'KPV', item_variant: '10mg'}]}));
  assert.doesNotMatch(JSON.stringify(sent()), /SECRET/);
  for (const options of [{gpc: true}, {choice: 'no'}]) assert.equal((await visit(tagged, {analytics, ...options})).document.querySelectorAll('script').length, 0);
  // Turning measurement off stops this page too and deletes the cookies.
  const box = window.document.querySelector('[data-measure-choice]');
  window.document.cookie = '_ga=GA1.1.1; Path=/';
  window.document.cookie = '_ga_TEST123=GS1; Path=/; Domain=moleculedept.com';
  window.document.cookie = 'bag=1; Path=/';
  box.checked = false;
  box.dispatchEvent(new window.Event('change'));
  assert.equal(window.document.cookie, 'bag=1');
  assert.equal(window['ga-disable-' + analytics], true);
});

test('an opt-out or a privacy signal stops measurement and forgets the source', async () => {
  for (const options of [{gpc: true}, {choice: 'no'}]) {
    const window = await visit(tagged, options);
    assert.equal(window.document.querySelectorAll('script').length, 0);
    assert.equal(window.va, undefined);
    assert.equal(window.localStorage.getItem('lab-source'), null);
    assert.equal(window.document.querySelector('[data-measure-choice]').checked, false);
  }
  const window = await visit(tagged), box = window.document.querySelector('[data-measure-choice]');
  box.checked = false;
  box.dispatchEvent(new window.Event('change'));
  assert.equal(window.localStorage.getItem('lab-measure'), 'no');
  assert.equal(window.localStorage.getItem('lab-source'), null);
});

test('every product page shows the volume and monthly prices that checkout charges', () => {
  const savings = require('../lib/savings');
  for (const product of products) {
    const {document} = new JSDOM(pages.find(page => page.path === '/product/' + product.id).html).window;
    const cents = Math.round(product.variants[0].priceUSD * 100), usd = value => '$' + (value / 100).toFixed(2);
    const counts = [...document.querySelectorAll('input[name=qty]')];
    assert.deepEqual(counts.map(input => Number(input.value)), [1, ...savings.config.volume.map(tier => tier.units)]);
    for (const input of counts) assert.equal(input.parentElement.querySelector('[data-each]').textContent, usd(savings.unitCents(cents, savings.volumeBps(Number(input.value)))));
    assert.equal(document.querySelector('input[name=qty]:checked').value, '1');
    // Nobody is put on a repeating charge by default.
    assert.equal(document.querySelector('input[name=delivery]:checked').value, 'once');
    assert.match(document.querySelector('[data-monthly]').textContent, new RegExp('^\\' + usd(savings.unitCents(cents, savings.config.monthly.bps))));
  }
  const terms = pages.find(page => page.path === '/commercial-terms').html;
  assert.match(terms, /id="monthly"/);
  for (const promise of [/until you cancel/, /never costs more than the total you agreed to/, /5 days before each charge/, /no fee to cancel/]) assert.match(terms, promise);
  assert.equal(pages.find(page => page.path === '/subscriptions').index, false);
});

test('identity data agrees with the sequence it prints', () => {
  for (const [sequence, options, formula, mass] of [['GEPPPGKPADDAGLV', {}, 'C62H98N16O22', 1419.5], ['LKKTETQ', {start: 'acetyl'}, 'C38H68N10O14', 889], ['SDKP', {start: 'acetyl', end: 'amide'}, 'C20H34N6O8', 486.5]]) {
    const found = chain(sequence, {acetyl: options.start === 'acetyl', amide: options.end === 'amide'});
    assert.equal(found, formula);
    assert(Math.abs(average(found) - mass) < .1, sequence);
  }
  assert(Math.abs(monoisotopic('C62H98N16O22') - 1418.704) < .001);
  assert.equal(ions(1418.7042)[0].mz.toFixed(3), '1419.711');
  for (const product of products) {
    const facts = about(product);
    assert(facts.sources.length > 0 && facts.sources.every(([label, address]) => label && address.startsWith('https://')), product.id);
    // Count the residues between the hyphens, leaving out what hangs on a side chain.
    if (facts.sequence && facts.residues) assert.equal(facts.sequence.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/^(?:Ac|H)-|-(?:NH2|OH)$|\bgamma-/g, '').split('-').length, facts.residues, product.id);
  }
});

test('a line never breaks inside a name, a CAS number or between a number and its unit', () => {
  assert.equal(tidy('<p>Add 5 mg of BPC-157 now</p>'), '<p>Add 5\u00a0mg of <span class="lab-keep">BPC-157</span> now</p>');
  assert.equal(tidy('<option>GHK-Cu 50 mg vial</option><h2>TB-500</h2>'), '<option>GHK-Cu 50 mg vial</option><h2>TB-500</h2>');
});

async function calculator() {
  const code = (await esbuild.build({entryPoints: [path.join(root, 'scripts/lab-store/client/calculator.js')], bundle: true, write: false, format: 'iife'})).outputFiles[0].text;
  const {window} = new JSDOM(all.find(page => page.path === '/reference/peptide-calculator').html, {runScripts: 'outside-only'});
  window.eval(code);
  const {document} = window, form = document.querySelector('[data-calculator]');
  return {form, async type(values) {
    for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
    form.dispatchEvent(new window.Event('input'));
    await new Promise(done => setTimeout(done, 260));
    return Object.fromEntries([...document.querySelectorAll('[data-out]')].map(node => [node.dataset.out, node.textContent.replace(/\s+/g, ' ')]));
  }};
}
test('the calculator repeats the example on its page and forgets end groups with their sequence', async () => {
  const {form, type} = await calculator(), first = await type({});
  assert.deepEqual([first.count, first.formula, first.average, first.exact], ['15', 'C62H98N16O22', '1,419.56 g/mol', '1,418.7042']);
  const marked = await type({sequence: 'Ac-SDKP-NH2'});
  assert.deepEqual([marked.formula, form.elements.start.value, form.elements.end.value], ['C20H34N6O8', 'acetyl', 'amide']);
  const plain = await type({sequence: 'Gly-His-Lys', amount: '5', volume: '2', target: '1'});
  assert.deepEqual([plain.formula, plain.strength, plain.needed, form.elements.start.value], ['C14H24N6O4', '2.5 mg/mL, 7.345 mM', '14.69 mL for 1 mM', '']);
  assert.equal((await type({sequence: 'GEXP'})).formula, '\u2013');
  assert.equal((await type({sequence: '', amount: '10', volume: '4'})).strength, '2.5 mg/mL');
});
test('the calculator dilutes a stock and converts mass units, and repeats the examples on its page', async () => {
  const {form} = await calculator(), {document, Event} = form.ownerDocument.defaultView;
  const read = (...names) => names.map(name => document.querySelector(`[data-out=${name}]`).textContent.replace(/\s+/g, ' '));
  const type = (tool, values) => {const target = document.querySelector(tool); for (const [name, value] of Object.entries(values)) target.elements[name].value = value; target.dispatchEvent(new Event('input'));};
  const printed = read('take', 'add', 'factor', 'mg', 'ug', 'ng');
  type('[data-dilution]', {}); type('[data-units]', {});
  assert.deepEqual(read('take', 'add', 'factor', 'mg', 'ug', 'ng'), printed);
  type('[data-dilution]', {stock: '1', goal: '2'});
  assert.deepEqual(read('add', 'factor'), ['\u2013', '\u2013']);
  type('[data-units]', {value: '250', unit: '0.001'});
  assert.deepEqual(read('mg', 'ug', 'ng'), ['0.25 mg', '250 µg', '250,000 ng']);
});
test('product headings name peptides as peptides, and only those', () => {
  const heading = id => new JSDOM(pages.find(page => page.path === '/product/' + id).html).window.document.querySelector('h1').textContent;
  // Google reads the shipping charge of one vial from the page data.
  for (const product of products) {
    const graph = JSON.parse(new JSDOM(pages.find(page => page.path === '/product/' + product.id).html).window.document.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
    graph.find(node => node['@type'] === 'ProductGroup').hasVariant.forEach(({offers}, index) => assert.equal(offers.shippingDetails.shippingRate.value, product.variants[index].priceUSD >= 100 ? '0.00' : '7.95'));
  }
  assert.deepEqual(['bpc-157', 'ghk-cu', 'nad', 'bacteriostatic-water'].map(heading), ['BPC-157 peptide', 'GHK-Cu peptide', 'NAD+', 'Bacteriostatic Water']);
});

test('the shipping price on the pages is the one checkout charges', () => {
  const delivery = require('../lib/delivery-options'), {free_shipping_threshold_cents: threshold} = require('../config/checkout.json');
  const usd = cents => '$' + (cents / 100).toFixed(2), {shipping_cents} = delivery.price({shipping: 'economy', extras: []}, false);
  assert.equal(delivery.price({shipping: 'economy', extras: []}, true).shipping_cents, 0);
  for (const route of ['/shipping-policy', '/support', '/product/kpv']) {
    const {html} = all.find(page => page.path === route);
    assert(html.includes(usd(shipping_cents)) && html.includes('$' + threshold / 100), route);
  }
});

test('the search files list every public page once, let crawlers in and carry current dates', () => {
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lab-search-')), before = process.env.VERCEL, listed = all.filter(page => page.index).map(page => page.path);
  // On the host the dates file is only read.
  process.env.VERCEL = '1';
  try {require('../scripts/lab-store/search.cjs').searchFiles(out, {products, reports: files, listed});}
  finally {if (before === undefined) delete process.env.VERCEL; else process.env.VERCEL = before;}
  const read = name => fs.readFileSync(path.join(out, name), 'utf8');
  assert.deepEqual([...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc><lastmod>\d{4}-\d\d-\d\d</g)].map(row => row[1]), listed.map(route => brand.origin + route));
  const crawl = read('robots.txt'), groups = crawl.split(/\n\n+/).filter(block => /^User-agent:/m.test(block));
  assert.deepEqual(groups[0].split('\n'), ['User-agent: *', 'Disallow: /api/']);
  // The assistants are named, allowed, and kept out of the same one place.
  for (const reader of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'OAI-SearchBot', 'Google-Extended']) assert.match(groups[1], new RegExp('^User-agent: ' + reader + '$', 'm'), reader);
  assert.match(groups[1], /\nAllow: \/\nDisallow: \/api\/$/);
  assert.match(crawl, new RegExp('Sitemap: ' + brand.origin + '/sitemap.xml\\n' + 'Sitemap: ' + brand.origin + '/sitemap-images.xml'));
  // Pictures are listed apart from the pages, each against the page that shows it.
  const pictures = [...read('sitemap-images.xml').matchAll(/<loc>([^<]+)<\/loc><image:image><image:loc>([^<]+)</g)];
  assert.deepEqual(pictures.map(row => row[1]), listed.filter(route => route.startsWith('/product/')).map(route => brand.origin + route));
  for (const [, page, picture] of pictures) assert.equal(picture, brand.origin + '/assets/lab-store/square/' + page.split('/').pop() + '.jpg');
  assert.doesNotMatch(read('sitemap.xml'), /image:/);
  assert.equal(read(brand.indexNowKey + '.txt'), brand.indexNowKey);
  for (const product of products) assert(read('llms.txt').includes(`${brand.origin}/product/${product.id})`), product.id);
  assert.doesNotMatch(read('llms-full.txt'), /undefined|NaN|\[object|<\/?[a-z]/i);
  // Publish the site once and commit page-dates.json when the words of a page change.
  for (const [route, [hash]] of Object.entries(dates.seen)) assert.equal(dates.known[route]?.[0], hash, route);
  fs.rmSync(out, {recursive: true});
});

test('every listed page has a plain text copy that says the same thing', () => {
  const {markdown} = require('../scripts/lab-store/markdown.cjs');
  // A copy carries no noindex, so account, payment and bag pages have none.
  for (const page of all.filter(page => !page.index)) assert.doesNotMatch(page.html, /text\/markdown/, page.path);
  for (const page of all.filter(page => page.index)) {
    const text = markdown({path: page.path, html: page.html});
    assert(text, page.path);
    // An assistant reads this instead of the markup, so it carries no markup.
    assert.doesNotMatch(text, /<\/?[a-z][^>]*>|&[a-z]+;|&#\d+;/i, page.path);
    assert.match(text, /^# .+\n\n.+\n\nSource: https:\/\//, page.path);
    assert(text.includes('Source: ' + brand.origin + page.path.replace(/^\/$/, '/')), page.path);
    // And the page points at it, so a reader that wants the words can find them.
    assert(page.html.includes(`<link rel="alternate" type="text/markdown" href="${page.path === '/' ? '/index.md' : page.path + '.md'}"`), page.path);
  }
  const refund = markdown({path: '/refund-policy', html: all.find(page => page.path === '/refund-policy').html});
  assert.match(refund, /We give you the return address when we approve a return/);
  const guide = markdown({path: '/reference/peptide-counterion', html: all.find(page => page.path === '/reference/peptide-counterion').html});
  assert.match(guide, /\n\| Material \| Salt \| CAS number of the salt \|\n\| --- \| --- \| --- \|\n/);
  assert.match(guide, /\[BPC-157\]\(https:\/\/www\.moleculedept\.com\/product\/bpc-157\)/);
});

test('a comparison page claims nothing about the other store and stays unlisted until its owner fills it in', () => {
  const {comparisons, rows} = require('../scripts/lab-store/compare.cjs');
  const saved = require('../config/comparisons.json'), drafts = all.filter(page => page.path.startsWith('/compare/'));
  assert.equal(drafts.length, 13);
  for (const page of saved) {
    const [draft] = comparisons({products, reports: files}, [{...page, checked: '', words: [], theirs: {}}]);
    assert.equal(draft.index, false);
    const cells = [...new JSDOM(draft.body).window.document.querySelectorAll('table tr')].slice(1).map(row => row.lastElementChild.textContent);
    assert.deepEqual([...new Set(cells)], ['—'], page.name);
    const theirs = Object.fromEntries(rows.map(([key]) => [key, 'Filled <b>in</b>']));
    const filled = {...page, checked: '2026-12-26', words: ['Written by the owner.'], theirs};
    const [done] = comparisons({products, reports: files}, [filled]);
    assert.equal(done.index, true);
    assert.doesNotMatch(done.body, /<b>|Draft/);
    // One empty cell, no date or no words keeps it out of search.
    for (const patch of [{checked: ''}, {words: []}, {theirs: {...theirs, returns: ' '}}])
      assert.equal(comparisons({products, reports: files}, [{...filled, ...patch}])[0].index, false);
  }
  // While they are drafts, nothing on the site leads to them.
  for (const draft of drafts.filter(page => !page.index)) {
    assert.match(draft.html, /<meta name="robots" content="[^"]*noindex/);
    for (const page of all) if (page !== draft) assert(!page.html.includes(`href="${draft.path}"`), page.path);
  }
  // A finished page is reached from the About page and from the other finished ones.
  const live = drafts.filter(page => page.index), about = all.find(page => page.path === '/about');
  for (const page of live) {
    assert(about.html.includes(`href="${page.path}"`), page.path);
    for (const other of live) assert.equal(other.html.includes(`href="${page.path}"`), other !== page, `${other.path} to ${page.path}`);
    // Every cell names something, and the page says when it was checked.
    assert.doesNotMatch(new JSDOM(page.html).window.document.querySelector('table').textContent, /—/, page.path);
    assert.match(page.html, /We checked .+ on [A-Z][a-z]{2} \d{1,2}, 20\d\d/, page.path);
    // On a phone the answers stack, so each one carries the name of its store.
    const shown = new JSDOM(page.html).window.document, cells = [...shown.querySelectorAll('.lab-compare tbody td')];
    assert.deepEqual([...new Set(cells.map(cell => cell.dataset.store))], shown.querySelector('h1').textContent.split(' vs '), page.path);
  }
  const {compared, listedPages} = require('../scripts/lab-store/compare.cjs');
  assert.deepEqual(listedPages().map(page => page.path), live.map(page => page.path));
  assert.equal(compared(saved.map(page => ({...page, checked: ''}))), '');
});

test('the review widget appears only with the profile and IDs Trustpilot gives', () => {
  const {widget, invitation} = require('../lib/trustpilot');
  const ready = {profile: 'https://www.trustpilot.com/review/moleculedept.com', business_unit_id: 'a'.repeat(24), template_id: 'b'.repeat(24)};
  assert.match(widget(ready), /data-businessunit-id="a{24}"/);
  assert.match(widget(ready), /https:\/\/widget\.trustpilot\.com\/bootstrap\/v5\//);
  for (const patch of [{profile: ''}, {profile: 'https://evil.example/review/x'}, {business_unit_id: ''}, {business_unit_id: '"><script>'}]) assert.equal(widget({...ready, ...patch}), '');
  // We never write a score, a count or a star ourselves.
  assert.doesNotMatch(widget(ready) + invitation(ready).html, /\d(?:\.\d)? (?:stars|out of)|\d+ reviews|★/i);
  const shown = Boolean(widget());
  assert.equal(all.some(page => page.html.includes('trustpilot')), shown);
});

test('titles and descriptions are unique and short enough to show in full', () => {
  const listed = all.filter(page => page.index).map(page => {
    const {document} = new JSDOM(page.html).window;
    return {route: page.path, title: document.title, description: document.querySelector('meta[name=description]').content};
  });
  for (const field of ['title', 'description']) assert.equal(new Set(listed.map(page => page[field])).size, listed.length, field);
  for (const {route, title, description} of listed) {
    assert(title.length >= 20 && title.length <= 70, `${route}: ${title}`);
    assert(description.length >= 60 && description.length <= 160, `${route}: ${description.length}`);
  }
});

test('the bag asks for no marketing consent and starts from the saved address', async () => {
  const bag = fs.readFileSync(path.join(root, 'nextzy-app/components/cart-drawer.tsx'), 'utf8');
  assert.match(bag, /email_opt_in:false,sms_opt_in:false/);
  const out = path.join(root, 'nextzy-app/.checkout-address.test.cjs');
  await esbuild.build({entryPoints: [path.join(root, 'nextzy-app/components/checkout-address.tsx')], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', packages: 'external', outfile: out, tsconfig: path.join(root, 'nextzy-app/tsconfig.json')});
  try {
    const {usPhone, fromSaved} = require(out);
    assert.equal(usPhone('(617) 555-0100'), '+16175550100');
    assert.equal(usPhone('+1 617 555 0100'), '+16175550100');
    assert.equal(usPhone(''), '');
    const saved = {line1: '1 Main St', line2: '', city: 'Boston', region: 'MA', postal_code: '02110', country: 'US'};
    assert.deepEqual(fromSaved({name: 'Ada Hall', ...saved}), {line1: '1 Main St', line2: '', city: 'Boston', region: 'MA', postal: '02110', country: 'US'});
    // The store ships within the United States, so an address elsewhere is not carried over.
    assert.equal(fromSaved({...saved, region: 'ON', postal_code: 'K1A 0B1', country: 'CA'})?.line1 || '', '');
  } finally {fs.rmSync(out, {force: true});}
});

test('changed pages are announced only when the key file is live', async () => {
  const {announce} = require('../scripts/lab-store/announce.cjs'), sent = [];
  const xml = '<url><loc>https://a.example/</loc><lastmod>2026-12-24</lastmod></url><url><loc>https://a.example/old</loc><lastmod>2026-01-01</lastmod></url>';
  const send = key => async (address, options) => {
    if (options) sent.push(JSON.parse(options.body));
    return {ok: true, status: 200, text: async () => address.endsWith('.txt') ? key : address.endsWith('.xml') ? xml : ''};
  };
  assert.deepEqual(await announce({today: '2026-12-24', send: send(brand.indexNowKey)}), {sent: 1});
  assert.deepEqual([sent[0].urlList, sent[0].host], [['https://a.example/'], new URL(brand.origin).host]);
  assert.deepEqual(await announce({everything: true, send: send(brand.indexNowKey)}), {sent: 2});
  await assert.rejects(announce({send: send('<html>')}), /not live yet/);
});

test('a search engine key file is published at the top of the site, and nothing else from its folder', t => {
  const from = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'keys-')), out = path.join(from, 'out'), key = 'a1'.repeat(16);
  t.after(() => fs.rmSync(from, {recursive: true, force: true}));
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(from, key + '.txt'), key + '\n');
  fs.writeFileSync(path.join(from, 'b2'.repeat(16) + '.txt'), 'other text');
  fs.writeFileSync(path.join(from, 'notes.txt'), 'notes');
  siteKeys(out, from);
  assert.deepEqual(fs.readdirSync(out), [key + '.txt']);
});

test('the affiliate page, join form and partner terms state the rates the store pays', () => {
  const text = route => new JSDOM(all.find(page => page.path === route).html).window.document.querySelector('main').textContent;
  const percent = bps => bps / 100 + '%', terms = require('../config/conversion.json').partner;
  for (const route of ['/affiliates', '/partner-terms'])
    for (const bps of [terms.first_order_bps, terms.repeat_order_bps, terms.customer_discount_bps]) assert(text(route).includes(percent(bps)), `${route} ${percent(bps)}`);
  assert(text('/partner-terms').includes(terms.version));
  assert(text('/account/partner').includes(`${percent(terms.first_order_bps)} of a customer’s first order and ${percent(terms.repeat_order_bps)}`));
  for (const old of ['/partners', '/partner', '/affiliate', '/partner-program']) assert.equal(land(old), '/affiliates');
});

test('no page promises approval on the spot without saying which answers a person reads first', () => {
  // An application is approved at once only when its answer describes laboratory work. Every promise has to say so.
  const promises = text => text.match(/[^.>]*\bapprove[sd]?\b[^.<]*?(?:on the spot|as soon as you send)[^.<]*\./gi) || [];
  const told = all.filter(page => promises(new JSDOM(page.html).window.document.body.textContent).length).map(page => page.path);
  for (const route of ['/', '/about', '/lab-accounts', '/privacy-policy']) assert(told.includes(route), route);
  for (const page of all) {
    const text = new JSDOM(page.html).window.document.body.textContent;
    for (const promise of promises(text)) assert.match(promise, /describes laboratory work/, page.path);
    if (told.includes(page.path)) assert.match(text, /a person (?:reads|on our team decides)/i, page.path);
  }
  // The same holds for the account page's script and the bag, which are not part of these pages.
  for (const file of ['scripts/lab-store/client/account.js', 'nextzy-app/components/cart-drawer.tsx']) {
    const found = promises(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.equal(found.length, 1, file);
    assert.match(found[0], /describes laboratory work is approved on the spot, and a person reads any other first/, file);
  }
  // The form says it where the answer is typed.
  const form = new JSDOM(all.find(page => page.path === '/lab-accounts').html).window.document;
  assert.equal(form.querySelector('textarea[name="research"]').getAttribute('aria-describedby'), 'research-help');
  assert.match(form.getElementById('research-help').textContent, /laboratory work is approved on the spot, and a person reads one that describes use on a person or names no laboratory work/);
});
