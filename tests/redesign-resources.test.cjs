'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {site} = require('../config/site.ts');
const {guides, collection} = require('../lib/research-guides.cjs');
const {tools, toolCollection} = require('../lib/research-tools.cjs');
const {glossary, terms, worksheets} = require('../lib/research-glossary.cjs');
const {renderDocumentationPage} = require('../scripts/research-guides-build.cjs');
const {buildAddedPages} = require('../scripts/additive-storefront.cjs');
const {transformResources} = require('../redesign/integration/resources.cjs');
const core = require('../redesign/integration/core-readings.json');
const {destination} = require('../redesign/integration/guide-consolidation.cjs');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'redesign/package/page-manifest.json'), 'utf8'));
const client = fs.readFileSync(path.join(root, 'redesign/client/resources.js'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'laboratory-calculations.js'), 'utf8');
const calculatorClient = fs.readFileSync(path.join(root, 'research-tools.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const text = node => node.textContent.replace(/\s+/g, ' ').trim();

function dom(t, html, route = '/') {
  const instance = new JSDOM(html, {url: site.origin + route, runScripts: 'outside-only'});
  t.after(() => instance.window.close());
  return instance;
}

function shell(t, route) {
  const file = path.join(root, 'redesign/package/site', route.slice(1), 'index.html');
  const html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '<!doctype html><html><head></head><body><header id="shell-header">Preserved shell</header><main id="view">Old package content</main><footer id="shell-footer">Preserved footer</footer></body></html>';
  return dom(t, html, route);
}

function native(t, page) { return dom(t, renderDocumentationPage(page, site), page.route).window.document; }

function integrate(t, route, source, options = {}) {
  const page = shell(t, route);
  const sources = options.nativeDocuments || new Map(source ? [[route, source]] : []);
  const handled = transformResources({document: page.window.document, route, nativeDocument: source, root, manifest, nativeDocuments: sources});
  return {page, doc: page.window.document, handled};
}

test('all 12 refined guides retain their complete current body, source references and native documents', t => {
  assert.equal(guides.length, 12);
  for (const guide of guides) {
    const source = native(t, guide);
    const original = source.documentElement.outerHTML;
    const expectedBody = text(source.querySelector('.guide-body'));
    const sourceLinks = [...source.querySelectorAll('.guide-sources a')].map(a => a.href);
    const {doc, handled} = integrate(t, guide.route, source);
    assert.equal(handled, true);
    assert.equal(doc.querySelector('#view h1').textContent, guide.title);
    assert.equal(text(doc.querySelector('#view .guide-body')), expectedBody, guide.route + ' retains all current content');
    assert.deepEqual([...doc.querySelectorAll('#view .guide-sources a')].map(a => a.href), sourceLinks);
    assert.equal(doc.querySelectorAll('#view h1').length, 1);
    for (const link of doc.querySelectorAll('#view a[href^="#"]')) assert.ok(doc.getElementById(link.hash.slice(1)), guide.route + ' ' + link.hash);
    assert.equal(source.documentElement.outerHTML, original, 'source document is read-only');
    assert.ok(doc.querySelector('link[type="application/rss+xml"][href="/research-guides.xml"]'));
  }
});

test('the complete hub covers all saved guide records, new guides, tools and downloads without duplicate directory destinations', t => {
  const {doc} = integrate(t, collection.route, native(t, collection));
  const saved = manifest.filter(record => (record.clean || record.route).startsWith('/research-documentation/'));
  assert.equal(saved.length, 159);
  const links = [...doc.querySelectorAll('[data-pr-entry-link]')].map(a => a.getAttribute('href'));
  assert.equal(links.length, 160 + tools.length + worksheets.length + 2);
  assert.equal(new Set(links).size, links.length);
  for (const record of saved) {
    const href = record.clean === '/research-documentation/unit-converter' ? '/research-tools/unit-conversion' : record.clean || record.route;
    assert.ok(links.includes(destination(href)), href + ' is discoverable in the full library');
  }
  for (const page of [...guides, ...tools, glossary]) assert.ok(links.includes(page.route), page.route);
  for (const sheet of worksheets) for (const format of ['html', 'csv']) assert.ok(doc.querySelector('a[href="' + sheet[format] + '"]'));
  const selected = [...doc.querySelectorAll('#start-here .pr-core-grid a')].map(a => a.getAttribute('href'));
  assert.equal(new Set(selected).size, 25);
  assert.deepEqual(selected, core.flatMap(group => group.items.map(([slug]) => '/research-documentation/' + slug)));
  for (const page of guides) assert.ok(selected.includes(page.route), 'every native guide remains featured');
  assert.equal(doc.querySelectorAll('[data-pr-curated] [data-resource-card]').length, tools.length + worksheets.length + 2);
  assert.equal(doc.querySelectorAll('#collection-index + p + ul a').length, 10);
  assert.equal(links.filter(link => link.startsWith('/research-library/')).length, 135);
  assert.equal(doc.querySelectorAll('[data-pr-kind="guide"]').length, 160);
  assert.equal(doc.querySelectorAll('[data-pr-kind="calculator"]').length, tools.length);
  assert.equal(doc.querySelector('[data-pr-controls]').hidden, true, 'no-JavaScript controls stay out of the way');
  assert.ok([...doc.querySelectorAll('[data-pr-entry]')].every(card => !card.hidden));
  assert.match(text(doc.getElementById('editorial-approach').parentNode), /prepared with AI assistance/);
  assert.ok(doc.querySelector('a[href="/research-guides.xml"]'));
  assert.equal(doc.querySelectorAll('script[src="/resource-browser.js"]').length, 0);
  const before = doc.querySelector('#view').outerHTML;
  transformResources({document: doc, route: collection.route, nativeDocument: native(t, collection), root, manifest});
  assert.equal(doc.querySelector('#view').outerHTML, before, 'integration is idempotent');
});

test('hub search and category controls filter the full library, reset correctly and keep input local', async t => {
  const {page, doc} = integrate(t, collection.route, native(t, collection));
  const w = page.window, calls = [];
  w.fetch = () => { calls.push('network'); throw Error('Unexpected request'); };
  w.XMLHttpRequest = function () { calls.push('xhr'); throw Error('Unexpected request'); };
  w.gtag = () => calls.push('analytics');
  for (const key of ['localStorage', 'sessionStorage']) Object.defineProperty(w, key, {get() { calls.push(key); throw Error('Unexpected storage'); }});
  w.history.pushState = () => calls.push('history');
  w.history.replaceState = () => calls.push('history');
  w.eval(client); await tick();
  const form = doc.querySelector('[data-pr-controls]'), query = doc.querySelector('[data-pr-query]');
  assert.equal(form.hidden, false);
  assert.equal(form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true})), false);
  doc.querySelector('[data-pr-category="tools"]').click();
  assert.equal(doc.querySelectorAll('[data-pr-entry]:not([hidden])').length, tools.length);
  assert.equal(doc.querySelector('[data-pr-status]').textContent, tools.length + ' resources shown');
  assert.equal(doc.querySelector('[data-pr-curated]').hidden, true);
  query.value = 'molar concentration'; query.dispatchEvent(new w.Event('input', {bubbles: true}));
  assert.equal(doc.querySelectorAll('[data-pr-entry]:not([hidden])').length, 1);
  assert.equal(doc.querySelector('[data-pr-entry]:not([hidden]) a').getAttribute('href'), '/research-tools/molar-concentration');
  query.value = 'a resource that does not exist'; query.dispatchEvent(new w.Event('input', {bubbles: true}));
  assert.equal(doc.querySelector('[data-pr-empty]').hidden, false);
  form.reset(); await tick();
  assert.equal(doc.querySelectorAll('[data-pr-entry]:not([hidden])').length, 160 + tools.length + worksheets.length + 2);
  assert.equal(doc.querySelector('[data-pr-curated]').hidden, false);
  assert.equal(doc.activeElement, query);
  assert.equal(query.value, '');
  assert.deepEqual(calls, []);
  assert.equal(w.location.href, site.origin + collection.route);
});

test('all five tools and both legacy calculator addresses keep the verified client, validation and assumptions', async t => {
  const sources = new Map(tools.map(tool => [tool.route, native(t, tool)]));
  const routes = [...tools.map(tool => [tool.route, tool.route]), ['/research-documentation/unit-converter', '/research-tools/unit-conversion'], ['/tools/mass-concentration', '/research-tools/mass-concentration']];
  const examples = {
    'peptide-molecular-weight': {sequence: 'GA'},
    'unit-converter': {value: '2.5', fromUnit: 'mg', toUnit: 'ug'},
    'mass-concentration': {mass: '12', massUnit: 'mg', volume: '6', volumeUnit: 'mL', outputUnit: 'mg/mL'},
    'molar-concentration': {mass: '10', massUnit: 'mg', molarMass: '200', volume: '100', volumeUnit: 'mL', outputUnit: 'mM'},
    dilution: {stockConcentration: '10', targetConcentration: '1', concentrationUnit: 'mM', finalVolume: '10', volumeUnit: 'mL'}
  };
  const expected = {'peptide-molecular-weight': /146\.1445 g\/mol/, 'unit-converter': /2500 µg/, 'mass-concentration': /2 mg\/mL/, 'molar-concentration': /0\.5 mmol\/L/, dilution: /Stock solution: 1 mL/};
  for (const [route, canonical] of routes) {
    const {page, doc} = integrate(t, route, sources.get(route), {nativeDocuments: sources});
    const form = doc.querySelector('form[data-lab-tool]');
    assert.ok(form);
    assert.equal(form.querySelector('[type="submit"]').disabled, true);
    assert.equal(doc.querySelector('#view').dataset.prCanonical, canonical);
    assert.deepEqual([...doc.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(src => ['/laboratory-calculations.js', '/research-tools.js'].includes(src)), ['/laboratory-calculations.js', '/research-tools.js']);
    assert.ok(doc.getElementById('formula')); assert.ok(doc.getElementById('example')); assert.ok(doc.getElementById('limits'));
    page.window.eval(engine); page.window.eval(calculatorClient); await tick();
    for (const [name, value] of Object.entries(examples[form.dataset.labTool])) form.elements.namedItem(name).value = value;
    form.querySelector('[type="submit"]').click();
    assert.match(form.querySelector('[data-lab-result]').textContent, expected[form.dataset.labTool]);
    assert.match(form.querySelector('[data-lab-result]').textContent, form.dataset.labTool === 'peptide-molecular-weight' ? /four decimal places/ : /12 significant digits/);
    const bad = form.querySelector('input'); bad.value = '-1';
    form.querySelector('[type="submit"]').click();
    assert.equal(form.querySelector('[data-lab-error]').hidden, false);
    assert.equal(doc.activeElement, bad);
    assert.equal(form.querySelector('[data-lab-result]').hidden, true);
  }
});

test('the glossary and calculator collection retain every term and all five current tool destinations', t => {
  const glossaryPage = integrate(t, glossary.route, native(t, glossary)).doc;
  for (const term of terms) assert.ok(glossaryPage.getElementById(term.slug), term.slug);
  assert.equal(terms.length, 27);
  const collectionPage = integrate(t, toolCollection.route, native(t, toolCollection)).doc;
  for (const tool of tools) assert.ok(collectionPage.querySelector('#view a[href="' + tool.route + '"]'));
});

test('the current 18 FAQ answers survive the redesign and remain searchable without changing source content', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-redesign-faq-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  fs.writeFileSync(path.join(out, 'shipping-policy.html'), '<!doctype html><html><head><title>Policy</title></head><body><main id="pure-policy-main"><div class="pure-policy-content"><span data-pure-policy-label></span><h1 id="pure-policy-title"></h1></div></main></body></html>');
  fs.writeFileSync(path.join(out, 'shop.html'), '<!doctype html><html><head><title>Shop</title></head><body><main id="ap-main"></main><script src="/storefront-v2.js"></script></body></html>');
  fs.copyFileSync(path.join(root, 'storefront-v2.js'), path.join(out, 'storefront-v2.js'));
  buildAddedPages(out, site);
  const source = dom(t, fs.readFileSync(path.join(out, 'faq.html'), 'utf8'), '/faq').window.document;
  const answers = [...source.querySelectorAll('main details')].map(text);
  assert.equal(answers.length, 18);
  const {page, doc} = integrate(t, '/faq', source);
  assert.deepEqual([...doc.querySelectorAll('#view details')].map(text), answers);
  assert.equal(doc.querySelectorAll('#learning-questions details').length, 8);
  page.window.eval(client); await tick();
  doc.querySelector('[data-pr-category="research"]').click();
  assert.equal(doc.querySelectorAll('[data-pr-entry]:not([hidden])').length, 8);
  const query = doc.querySelector('[data-pr-query]');
  query.value = 'molar mass'; query.dispatchEvent(new page.window.Event('input', {bubbles: true}));
  const match = doc.querySelector('details[data-pr-entry]:not([hidden])');
  assert.ok(match.open); assert.match(match.textContent, /mg\/mL/);
  assert.deepEqual([...doc.querySelectorAll('#view details')].map(text), answers);
});

test('saved guide contents retain keyboard-accessible section links after the old SPA is removed', t => {
  const source = manifest.find(record => (record.clean || '').startsWith('/research-documentation/') && !guides.some(guide => guide.route === record.clean) && record.clean !== '/research-documentation/unit-converter');
  const {doc, handled} = integrate(t, source.clean, null);
  assert.equal(handled, true);
  assert.equal(doc.querySelectorAll('#view button[data-ed-jump]').length, 0);
  const links = [...doc.querySelectorAll('#view .ed-toc a[href^="#"]')];
  assert.ok(links.length > 0);
  for (const link of links) assert.ok(doc.getElementById(link.hash.slice(1)));
});

test('unrelated pages are left to their owner and missing current resource content fails visibly', t => {
  const ordinary = shell(t, '/shop');
  const original = ordinary.window.document.querySelector('#view').outerHTML;
  assert.equal(transformResources({document: ordinary.window.document, route: '/shop', root, manifest}), false);
  assert.equal(ordinary.window.document.querySelector('#view').outerHTML, original);
  const missing = shell(t, '/research-tools/molar-concentration');
  assert.throws(() => transformResources({document: missing.window.document, route: '/research-tools/molar-concentration', root, manifest, nativeDocuments: new Map()}), /Missing current native educational content/);
});
