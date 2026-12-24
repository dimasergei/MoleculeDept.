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
const {policies} = require('../scripts/lab-store/publish.cjs');
const routes = require('../scripts/lab-store/routes.cjs');
const {rebrand} = require('../scripts/lab-store/brand.cjs');
const brand = require('../config/brand.json');
const root = path.resolve(__dirname, '..');
// A build in progress holds the earlier table in the working copy. Check the committed one.
const vercel = JSON.parse(execFileSync('git', ['show', ':vercel.json'], {cwd: root, encoding: 'utf8', maxBuffer: 1 << 25}));

const products = catalog(), files = reports();
const pages = build({products, reports: files, assets: {head: ''}});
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
  for (const page of pages) {
    const dom = new JSDOM(page.html), doc = dom.window.document;
    for (const node of doc.querySelectorAll('script,style')) node.remove();
    const text = doc.title + ' ' + doc.querySelector('meta[name="description"]').content + ' ' + doc.body.textContent.replace('We do not give advice on human use, dosing or preparation.', '');
    assert.doesNotMatch(text, guidance, page.path);
    assert.doesNotMatch(text, retired, page.path);
    // Checkout terms still explain what happens to memberships already paid for.
    if (page.path !== '/commercial-terms') assert.doesNotMatch(text, /membership/i, page.path);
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
  for (const kept of ['class="pure-search"', 'Get Pure Skin payment page', 'Pure WHITE', 'PURE_MODE', '/PURE/file', 'window.PureFunnel']) assert.equal(rebrand(kept), kept);
});

test('structured data never claims a rating or stock that the site cannot show', () => {
  for (const page of pages) assert.doesNotMatch(page.html, /aggregateRating|"Review"|InStock/, page.path);
});

test('the committed route table is the one the build publishes', () => {
  const retired = [...new Set(legacy.rewrites.map(row => /^\/product\/([a-z0-9-]+)$/.exec(row.source)?.[1]).filter(id => id && !current.has(id)))];
  const paths = [...pages.map(page => page.path), ...Object.keys(policies).map(name => '/' + name)];
  const expected = routes.transform(legacy, {pages: paths, products: products.map(product => product.id), retired});
  assert.deepEqual(vercel, JSON.parse(JSON.stringify(expected)));
});

test('payment, sign-in, plan and API behavior keeps its routes, schedules and headers', () => {
  for (const key of Object.keys(legacy)) if (!['redirects', 'rewrites', 'headers'].includes(key)) assert.deepEqual(vercel[key], legacy[key], key);
  const rewrites = new Set(vercel.rewrites.map(row => row.source)), redirects = new Map(vercel.redirects.map(row => [row.source, row.destination]));
  for (const row of legacy.rewrites.filter(row => row.destination.startsWith('/api/') && !row.destination.includes('?catalog_view=') || /^\/(?:account|my-account)/.test(row.source)))
    assert(rewrites.has(row.source) || redirects.has(row.source), row.source);
  for (const route of ['/account', '/account/:path*', '/monthly-orders', '/gift-cards', '/checkout', '/track-order']) assert(rewrites.has(route), route);
  for (const [source, destination] of redirects) {
    assert.notEqual(source, destination);
    assert(!redirects.has(destination.replace(/[?#].*$/, '')), 'Redirect chain from ' + source);
    if (!/[:]/.test(source)) assert(!rewrites.has(source), source);
  }
  for (const id of ['glow', 'cagrilintide']) assert.equal(redirects.get('/product/' + id), '/peptides', id);
  assert.equal(redirects.get('/product/bac-3'), '/product/bacteriostatic-water');
});

test('every build starts from the earlier route table and ends with the current storefront', () => {
  assert.match(require('../package.json').scripts.prebuild, /^node scripts\/lab-store\/routes\.cjs --restore && /);
  const integration = fs.readFileSync(path.join(root, 'scripts/integrate-nextzy-storefront.cjs'), 'utf8');
  const steps = [...integration.matchAll(/\.then\(\(\)=>require\('([^']+)'\)/g)].map(row => row[1]);
  assert.equal(steps.at(-1), './lab-store/publish.cjs');
});

test('the gift migration names the trigger that is installed', () => {
  const dir = path.join(root, 'supabase/migrations'), name = '20261224090000_stop_first_order_solution_gift.sql';
  const trigger = /drop trigger if exists (\w+) on (public\.\w+)/.exec(fs.readFileSync(path.join(dir, name), 'utf8'));
  const earlier = fs.readdirSync(dir).filter(file => file < name).map(file => fs.readFileSync(path.join(dir, file), 'utf8')).join('\n');
  assert.match(earlier, new RegExp(`create trigger ${trigger[1]}\\b[\\s\\S]{0,120}on ${trigger[2]}`));
});
