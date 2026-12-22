'use strict';

const fs = require('node:fs');
const {digest} = require('../lib/storefront-asset-versions.cjs');
const {readCatalogAsset} = require('./integration/responsive-media.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {JSDOM} = require('jsdom');
const {canOptimize, deliveryInputs, prefix: deliveryPrefix} = require('./integration/public-assets.cjs');

const ORIGIN = 'https://getpurelabs.com';
const BASELINE = 'e23b64b444261c567ba161ddb8c20c52dc2d8161';
const PACKAGE_DIGEST = 'e38b0609287f0ea811959889cd4c2b05c3ec8eece8e85f87338fdf2909641e28';
const RESOURCE_ROUTES = [
  '/research-documentation/measurement-uncertainty-and-detection-limits',
  '/research-documentation/reading-research-studies',
  '/research-glossary', '/research-tools', '/research-tools/unit-conversion',
  '/research-tools/peptide-molecular-weight', '/research-tools/mass-concentration', '/research-tools/molar-concentration', '/research-tools/dilution'
];
const plain = value => String(value || '').replace(/\s+/g, ' ').trim();
const htmlText = html => plain(JSDOM.fragment(html || '').textContent);
const referenceText = node => {
  if (!node) return '';
  const copy = node.cloneNode(true);
  copy.querySelectorAll('noscript,script').forEach(child => child.remove());
  return plain(copy.textContent);
};
const asRoute = value => {
  try { return new URL(value, ORIGIN).pathname.replace(/\/$/, '') || '/'; } catch { return null; }
};

function issueCollector() {
  const issues = new Map();
  function add(code, route, detail) {
    const key = code + '\0' + detail;
    if (!issues.has(key)) issues.set(key, {code, detail, routes: new Set()});
    if (route) issues.get(key).routes.add(route);
  }
  return {add, values: () => [...issues.values()].map(issue => ({...issue, routes: [...issue.routes].sort()}))};
}

function pageFile(out, row) {
  if (row.url === '/') return path.join(out, 'index.html');
  if (row.owner === 'integrated') return path.join(out, '__pure_design/pages', row.url.slice(1), 'index.html');
  const route = ['/checkout', '/my-account'].includes(row.url) ? '/account' : row.url;
  const candidates = [path.join(out, route === '/' ? 'index.html' : route.slice(1) + '.html'), path.join(out, route.slice(1), 'index.html')];
  return candidates.find(file => fs.existsSync(file)) || candidates[0];
}

function verifyHomepagePublication(out, add) {
  const served = path.join(out, 'index.html');
  const integrated = path.join(out, '__pure_design/pages/index.html');
  if (!fs.existsSync(served) || !fs.existsSync(integrated)) {
    add('homepage-publication', '/', 'Both the filesystem homepage and its integrated output must exist.');
    return;
  }
  if (!fs.readFileSync(served).equals(fs.readFileSync(integrated))) add('homepage-filesystem-shadow', '/', 'The filesystem index.html differs from the integrated homepage and takes precedence over its Vercel rewrite.');
}

function localUrl(raw, route) {
  if (!raw || /^(?:mailto:|tel:|data:|blob:)/i.test(raw)) return null;
  let value;
  try { value = new URL(raw, ORIGIN + route); } catch { return {invalid: true, raw}; }
  if (![ORIGIN, 'https://www.getpurelabs.com'].includes(value.origin)) return null;
  return value;
}

function inspectPage(document, row, add) {
  const route = row.url;
  for (const [selector, label] of [['head title', 'title'], ['head meta[name="description"]', 'description'], ['head link[rel="canonical"]', 'canonical']]) {
    const nodes = [...document.querySelectorAll(selector)];
    if (nodes.length !== 1) add('metadata-count', route, 'Expected one ' + label + '; found ' + nodes.length + '.');
    if (nodes.length === 1 && !plain(label === 'description' ? nodes[0].content : label === 'canonical' ? nodes[0].getAttribute('href') : nodes[0].textContent)) add('metadata-empty', route, label + ' is empty.');
  }
  const canonical = document.querySelector('head link[rel="canonical"]')?.getAttribute('href');
  if (canonical !== ORIGIN + row.canonical) add('canonical-mismatch', route, 'Actual canonical ' + canonical + ' differs from manifest canonical ' + ORIGIN + row.canonical + '.');
  const robots = [...document.querySelectorAll('meta[name="robots"]')].map(node => node.content).join(',');
  if (row.indexable && /(?:^|[\s,])noindex(?:[\s,]|$)/i.test(robots)) add('indexable-blocked', route, 'An indexable canonical page contains noindex.');
  if (!row.indexable && row.canonical === route && !/noindex/i.test(robots)) add('private-page-indexing', route, 'A nonindexable self-canonical route is missing noindex.');
  const headings = [...document.querySelectorAll('main h1')];
  if (row.owner === 'integrated' && headings.length !== 1) add('heading-count', route, 'Expected one static main heading; found ' + headings.length + '.');
  if (row.title !== document.title) add('manifest-title', route, 'Manifest title differs from the actual document title.');
  if (row.description !== document.querySelector('meta[name="description"]')?.content) add('manifest-description', route, 'Manifest description differs from the actual document description.');
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent);
      if (!data || typeof data !== 'object') add('jsonld-value', route, 'Structured data must be a JSON object or array.');
    } catch (error) { add('jsonld-parse', route, 'Invalid structured-data JSON: ' + error.message); }
  }
  for (const script of document.querySelectorAll('script[src]')) {
    if (/\/(?:store|search)\.js(?:[?#]|$)/i.test(script.getAttribute('src'))) add('legacy-spa', route, 'The old storefront or search SPA is still loaded: ' + script.getAttribute('src'));
  }
  if (document.querySelector('[data-search-policy="private"], [data-original-product]')) add('preview-plumbing', route, 'Private-preview or original-product plumbing remains in the release.');
  if (route === '/' && document.querySelector('#pure-hero-variants')) {
    const reference = JSON.parse(document.getElementById('pure-hero-variants').textContent)['bpc-157']?.image;
    const placements = ['.hero-vial','.hero-vial-reflection','.collection-pair .research-art img','link[rel="preload"][as="image"]'];
    for (const selector of placements) {
      const node = document.querySelector(selector);
      if (!reference || (node?.getAttribute('src') || node?.getAttribute('href')) !== reference) add('vial-brand',route,'Catalog vial missing at '+selector);
    }
    if (document.querySelector('.hero-stage video,[src$="/vial-still.webp"]')) add('vial-brand',route,'Superseded packaging is still present.');
  }
  // Include metadata and JSON-LD as well as visible links and JS entry points.
  const retiredService = /\b(?:pick[ -]?up (?:in|and|or|by|available|today)|(?:local|waterloo|arrange|arranged|offer) pick[ -]?up|local delivery|local service in Waterloo|collecte se fait|livraison locale|local-request|data-local-inquiry|local-inquiry\.js|local-engagement\.js)\b/i;
  const retired = document.documentElement.outerHTML.match(retiredService);
  if (retired) add('retired-service',route,'Unexpected local fulfillment offer: '+retired[0]);
  const visibleText = plain(document.body?.textContent);
  if (/private preview|to demo cart|original product page|local review only|not deployed/i.test(visibleText)) add('preview-copy', route, 'Private preview, demo cart, original product page or undeployed copy remains.');
  const ids = new Set();
  for (const node of document.querySelectorAll('[id]')) {
    if (node.id && ids.has(node.id)) add('duplicate-id', route, 'Duplicate document ID: ' + node.id);
    ids.add(node.id);
  }
  return {ids, canonical, heading: plain(headings[0]?.textContent)};
}

function verifyProtectedSources(root, add) {
  const git = spawnSync('git', ['cat-file', '-e', BASELINE + '^{commit}'], {cwd: root, encoding: 'utf8'});
  if (git.error || git.status !== 0) return {status: 'skipped', reason: 'The baseline Git commit is unavailable in this deployment checkout.'};
  const paths = ['api', 'supabase', 'lib', ...fs.readdirSync(root).filter(file => file.endsWith('.js') && fs.statSync(path.join(root, file)).isFile())];
  const tree = spawnSync('git', ['ls-tree', '-r', BASELINE, '--', ...paths], {cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
  if (tree.status !== 0) { add('protected-source-check', null, 'Unable to read the available baseline Git tree.'); return {status: 'failed'}; }
  let checked = 0;
  const changed = [];
  for (const line of tree.stdout.trim().split('\n')) {
    const match = /^\d+ blob ([a-f0-9]+)\t(.+)$/.exec(line);
    if (!match || match[2] === 'lib/public-catalog-shell.html') continue;
    const [, expected, relative] = match;
    checked += 1;
    let actual;
    try {
      const bytes = fs.readFileSync(path.join(root, relative));
      actual = crypto.createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    } catch { actual = null; }
    if (actual !== expected) { changed.push(relative); add('protected-source-changed', null, relative + ' differs byte-for-byte from ' + BASELINE + '.'); }
  }
  return {status: changed.length ? 'failed' : 'passed', baseline: BASELINE, filesChecked: checked, changed};
}

function* verifyPages({root = path.resolve(__dirname, '..'), checkGit = false} = {}) {
  const collector = issueCollector();
  const add = collector.add;
  const out = path.join(root, 'public-build');
  const readJson = (file, label) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); }
    catch (error) { add('input-read', null, label + ': ' + error.message); return null; }
  };
  const manifest = readJson('redesign/release-manifest.json', 'Release manifest');
  const packagePages = readJson('redesign/package/page-manifest.json', 'Source package manifest');
  const config = readJson('vercel.json', 'Deployment routing');
  const catalog = readJson('lib/catalog.json', 'Current catalog');
  const {retiredRoutes} = require('./integration/catalog-retirement.cjs');
  const reportData = readJson('data/supplier-coas.json', 'Current supplier reports');
  if (!manifest?.pages || !packagePages || !config || !catalog || !reportData) return {ok: false, errors: collector.values()};
  for (const [index, rule] of (config.redirects || []).entries()) {
    if (typeof rule.source !== 'string' || rule.source.length > 4096) add('redirect-pattern-limit', null, 'Redirect ' + index + ' must have a source pattern no longer than 4096 characters.');
  }
  for (const url of Object.keys(manifest.deliveryAssets || {})) {
    const fingerprint = url.match(/\.([a-f0-9]{16})\.(?:js|css)$/)?.[1];
    const file = path.join(out, url);
    if (!url.startsWith(deliveryPrefix) || !fingerprint || !fs.existsSync(file) ||
        crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16) !== fingerprint) {
      add('asset-digest', null, 'Invalid content fingerprint: ' + url);
    }
  }
  // These legacy slash and HTML entry points are validated against the deployed configuration.
  const {tools} = require('../lib/research-tools.cjs');
  const slugs = tools.map(tool => tool.route.split('/').at(-1));
  const toolPattern = '/research-tools/:tool(' + slugs.join('|') + ')';
  if (!config.rewrites?.some(rule => rule.source === toolPattern && rule.destination === '/research-tools/:tool.html')) {
    add('calculator-routing', '/research-tools', 'Native calculator rewrite must publish every registered tool.');
  }
  for (const suffix of ['/', '.html']) {
    if (!config.redirects?.some(rule => rule.source === toolPattern + suffix && rule.destination === '/research-tools/:tool' && rule.statusCode === 301)) {
      add('calculator-routing', '/research-tools', 'Missing permanent redirect for calculator aliases ending in ' + suffix);
    }
  }
  const rows = manifest.pages;
  verifyHomepagePublication(out, add);
  const routes = new Map(rows.map(row => [row.url, row]));
  if (routes.size !== rows.length) add('route-duplicates', null, 'The release manifest contains duplicate routes.');
  if (manifest.sourceArchiveSha256 !== PACKAGE_DIGEST) add('source-package', null, 'The release no longer identifies the approved package archive.');
  const consolidation = require('./integration/guide-consolidation.cjs');
  const activePackage = packagePages.filter(page => !retiredRoutes.has(page.clean));
  if (packagePages.length !== 312 || manifest.preservedPackageRoutes !== activePackage.length) add('package-count', null, 'Preserve every source route except the retired cosmetic range.');
  for (const page of activePackage) {
    const moved = consolidation.redirects[page.clean];
    if (moved) {
      const [hub,id]=moved.split('#');
      if (routes.has(page.clean) || !routes.get(hub)?.indexable ||
          !config.redirects.some(rule=>rule.source===page.clean && rule.destination===moved && rule.statusCode===301) ||
          !fs.readFileSync(path.join(out,'__pure_design/pages',hub.slice(1),'index.html'),'utf8').includes('id="'+id+'"')) {
        add('chapter-missing',page.clean,'Missing permanent redirect or archived article.');
      }
    } else if (!routes.has(page.clean)) add('package-route-missing', page.clean, 'Approved package route missing from release.');
    if (!fs.existsSync(path.join(root, 'redesign/package/site', page.clean.slice(1), 'index.html'))) add('package-source-missing', page.clean, 'Approved source HTML is absent from the package.');
  }
  for (const route of retiredRoutes) {
    if (routes.has(route) || config.redirects?.some(rule => rule.source === route) ||
        fs.existsSync(path.join(out, '__pure_design/pages', route.slice(1), 'index.html'))) {
      add('retired-route', route, 'Retired storefront URL is still published.');
    }
  }
  for (const route of RESOURCE_ROUTES) if (!routes.has(route)) add('resource-route-missing', route, 'Current resource release route missing from merged release.');
  if (manifest.totalRoutes !== rows.length) add('manifest-count', null, 'totalRoutes disagrees with the page records.');
  const existingFiles = new Map();
  const exists = file => {
    if (!existingFiles.has(file)) existingFiles.set(file, fs.existsSync(file) && fs.statSync(file).isFile());
    return existingFiles.get(file);
  };
  const fileForPath = pathname => {
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { return null; }
    const relative = decoded.replace(/^\/+/, '');
    const direct = path.resolve(out, relative);
    if (direct !== out && !direct.startsWith(out + path.sep)) return null;
    const candidates = [direct, path.join(direct, 'index.html'), direct + '.html'];
    return candidates.find(exists) || null;
  };
  const assets = new Map();
  function asset(raw, baseRoute, route) {
    const url = localUrl(raw, baseRoute);
    if (!url) return;
    if (url.invalid) { add('asset-url', route, 'Invalid local asset URL: ' + raw); return; }
    const file = fileForPath(url.pathname);
    if (!file) add('asset-missing', route, 'Local asset not found: ' + url.pathname);
    else if (/\.css$/i.test(url.pathname) && !assets.has(file)) assets.set(file, {url: url.pathname, route});
  }
  const pages = new Map();
  const scriptIds = new Map();
  const links = [];
  const totals = {routes: 0, products: 0, variants: 0, supplierReports: 0, wbsLabels: 0, glossaryTerms: 0, faqAnswers: 0, relatedProductLinks: 0, rssItems: 0};
  let expectedRelatedProductLinks = 0;
  let expectedFaqAnswers = null;
  const productById = new Map(catalog.map(product => [product.id, product]));
  const {productIntro} = require(path.join(root, 'lib/product-static-content.cjs'));
  const {guides} = require(path.join(root, 'lib/research-guides.cjs'));
  const {terms, glossary} = require(path.join(root, 'lib/research-glossary.cjs'));
  const {researchFaqs} = require(path.join(root, 'lib/research-faq.cjs'));
  for (const row of rows) {
    const file = pageFile(out, row);
    if (row.owner === 'integrated') {
      const rewrite = (config.rewrites || []).find(rule => rule.source === row.url && !rule.has?.length);
      const expected = '/__pure_design/pages' + (row.url === '/' ? '' : row.url) + '/index.html';
      if (rewrite?.destination !== expected) add('page-routing', row.url, 'The public route does not rewrite to its integrated HTML output.');
    }
    if (row.indexable) {
      const redirect = (config.redirects || []).find(rule => rule.source === row.url && !rule.has?.length && !rule.missing?.length);
      if (redirect && asRoute(redirect.destination) !== row.url) add('canonical-redirected', row.url, 'An indexable canonical is shadowed by a redirect to ' + redirect.destination + '.');
    }
    if (!exists(file)) { add('page-missing', row.url, 'Manifest route has no output file: ' + path.relative(out, file)); continue; }
    let dom;
    try { dom = new JSDOM(fs.readFileSync(file, 'utf8')); }
    catch (error) { add('page-parse', row.url, error.message); continue; }
    const document = dom.window.document;
    if (row.indexable) {
      for (const node of document.querySelectorAll('script[src],link[rel="stylesheet"][href]')) {
        const url = node.getAttribute(node.tagName === 'SCRIPT' ? 'src' : 'href');
        if (canOptimize(node) && !manifest.deliveryAssets?.[url]?.length) {
          add('asset-delivery', row.url, 'Missing published CSS/JS asset mapping: ' + url);
        }
      }
    }
    totals.routes += 1;
    const inspection = inspectPage(document, row, add);
    if (row.url === '/volume-pricing') {
      const route = config.rewrites.find(rule => rule.source === row.url);
      if (row.owner !== 'native' || route?.destination !== '/volume-pricing.html'
          || !document.querySelector('#ap-main [data-workspace-reference]')
          || ![...document.querySelectorAll('script[src]')].some(node =>
            deliveryInputs(node, manifest.deliveryAssets).some(url => url.split('?')[0] === '/workspace-v2.js'))) {
        add('volume-builder',row.url,'Volume Pricing must serve the native bulk builder with its catalog runtime and tier reference.');
      }
      const alias = config.redirects.find(rule => rule.source === '/bulk-orders');
      const checkout = config.rewrites.find(rule => rule.source === '/bulk-orders/checkout');
      if (alias?.destination !== row.url || ![301,308].includes(alias.statusCode) || checkout?.destination !== '/account.html') {
        add('volume-routing',row.url,'Preserve the historical bulk URL and its checkout.');
      }
    }
    // Account and checkout render authenticated sections after sign-in. Accept
    // anchors explicitly declared in their shipped scripts, not arbitrary hashes.
    if (row.owner === 'native') for (const script of document.querySelectorAll('script[src]')) {
      const url = localUrl(script.getAttribute('src'), row.url);
      const sourceFile = url && !url.invalid ? fileForPath(url.pathname) : null;
      if (!sourceFile) continue;
      if (!scriptIds.has(sourceFile)) {
        const source = fs.readFileSync(sourceFile, 'utf8');
        scriptIds.set(sourceFile, [...source.matchAll(/\bid=["']([a-zA-Z][\w:.-]*)["']/g)].map(match => match[1]));
      }
      for (const id of scriptIds.get(sourceFile)) inspection.ids.add(id);
    }
    pages.set(row.url, {...inspection, file, row});
    for (const node of document.querySelectorAll('script[src],img[src],source[src],video[src],audio[src],iframe[src],link[rel="stylesheet"][href],link[rel="preload"][href],link[rel="icon"][href],link[rel="apple-touch-icon"][href],image[href],image[xlink\\:href]')) {
      asset(node.getAttribute('src') || node.getAttribute('href') || node.getAttribute('xlink:href'), row.url, row.url);
    }
    for (const video of document.querySelectorAll('video')) {
      for(const name of ['data-film','poster']) if (video.hasAttribute(name)) asset(video.getAttribute(name),row.url,row.url);
    }
    for (const node of document.querySelectorAll('[srcset]')) for (const candidate of node.getAttribute('srcset').split(',')) asset(candidate.trim().split(/\s+/)[0], row.url, row.url);
    for (const node of document.querySelectorAll('style,[style]')) {
      const css = node.tagName === 'STYLE' ? node.textContent : node.getAttribute('style');
      for (const match of css.matchAll(/url\(\s*["']?([^\s)"']+)["']?\s*\)/g)) asset(match[1], row.url, row.url);
    }
    for (const node of document.querySelectorAll('a[href],form[action]')) {
      const raw = node.getAttribute(node.tagName === 'FORM' ? 'action' : 'href');
      if (/^javascript:/i.test(raw || '')) add('javascript-link', row.url, 'A navigation link uses javascript: instead of an accessible action.');
      const url = localUrl(raw, row.url);
      if (url?.invalid) add('link-url', row.url, 'Invalid link URL: ' + raw);
      else if (url) links.push({from: row.url, raw, pathname: asRoute(url.href), hash: url.hash, node: node.tagName, dynamic: node.hasAttribute('data-action') || node.hasAttribute('data-pure-inline-search')});
    }
    if (row.url.startsWith('/product/')) {
      const id = row.url.slice('/product/'.length), product = productById.get(id);
      if (!product) add('unknown-product-page', row.url, 'Product page has no current catalog item.');
      else {
        totals.products += 1;
        const options = [...document.querySelectorAll('#detail-size option')].map(option => option.value);
        totals.variants += options.length;
        if (JSON.stringify(options) !== JSON.stringify(product.variants.map(variant => variant.size))) add('product-variants', row.url, 'Published variant choices differ from the current catalog.');
        const actual = document.querySelector('[data-product-reference]');
        const expected = JSDOM.fragment(productIntro(product)).querySelector('[data-product-reference]');
        const expectedRelated = [...expected.querySelectorAll('h2')].find(node => node.textContent === 'Related materials');
        expectedRelatedProductLinks += expectedRelated?.nextElementSibling?.querySelectorAll('a[href^="/product/"]').length || 0;
        if (!actual || referenceText(actual) !== referenceText(expected)) add('scientific-reference', row.url, 'Current native product research notes or documentation were changed or omitted.');
        const related = [...(actual?.querySelectorAll('h2') || [])].find(node => node.textContent === 'Related materials');
        totals.relatedProductLinks += related?.nextElementSibling?.querySelectorAll('a[href^="/product/"]').length || 0;
        if (Number(document.querySelector('#detail-price [data-usd-cents]')?.dataset.usdCents) !== Math.round(product.variants[0].price * 100)) add('product-price', row.url, 'Initial product price differs from authoritative catalog pricing.');
      }
    }
    if (row.url === '/shop') {
      const cards = [...document.querySelectorAll('#catalog-results [data-shop-card]')];
      const ids = catalog.map(p=>p.id).sort();
      if (new Set(ids).size !== ids.length || JSON.stringify(cards.map(c=>c.dataset.shopCard).sort()) !== JSON.stringify(ids)) add('catalog-coverage', row.url, 'The static catalog must include every current product exactly once.');
    }
    if (row.url === '/coas') {
      const cards = [...document.querySelectorAll('#report-results [data-pure-report]')];
      totals.supplierReports = cards.length;
      totals.wbsLabels = cards.filter(card => card.dataset.reportSupplier === 'wbspeptide' && /Laboratory verification\s*Not independently confirmed/.test(card.textContent)).length;
      for (const report of reportData.reports) {
        const card = document.getElementById('report-' + report.id);
        if (!card) { add('supplier-report-missing', row.url, 'Missing current supplier reference: ' + report.id); continue; }
        if (card.querySelectorAll('.labs-chip').length!==1 || !['Supplier report','Sample reference'].includes(card.querySelector('.labs-chip').textContent) || !document.getElementById('report-scope')?.textContent.includes('submitted sample')) add('supplier-lot-claim', row.url, 'The fulfilled-lot limitation is missing for ' + report.id + '.');
        if (report.document_type === 'images') {
          const sheets = [...card.querySelectorAll('.coa-image-sheets img')].map(img => img.getAttribute('src'));
          if (JSON.stringify(sheets) !== JSON.stringify(report.document_pages) ||
              ![...card.querySelectorAll('a')].some(link => link.getAttribute('href') === report.source_library_url)) {
            add('supplier-original', row.url, 'Supplier record or original report sheet missing for ' + report.id + '.');
          }
        } else if (![...card.querySelectorAll('a')].some(link => link.getAttribute('href') === report.document_url)) {
          add('supplier-original', row.url, 'Original supplier document missing for ' + report.id + '.');
        }
        if (!card.textContent.includes(report.supplier) || !card.textContent.includes(report.report_client)) add('supplier-provenance', row.url, 'Supplier or report client missing for ' + report.id + '.');
      }
    }
    if (row.url === '/research-glossary') {
      totals.glossaryTerms = terms.filter(term => document.getElementById(term.slug)).length;
      for (const term of terms) if (!plain(document.querySelector('main')?.textContent).includes(plain(term.definition))) add('glossary-definition', row.url, 'Current glossary definition missing: ' + term.term);
    }
    if (row.url === '/faq') {
      totals.faqAnswers = document.querySelectorAll('main details').length;
      for (const faq of researchFaqs) if (!document.getElementById(faq.id) || !plain(document.querySelector('main')?.textContent).includes(htmlText(faq.answer))) add('learning-faq', row.url, 'Current educational answer missing: ' + faq.question);
      const nativeFaqFile = path.join(out, 'faq.html');
      if (exists(nativeFaqFile)) {
        const nativeDom = new JSDOM(fs.readFileSync(nativeFaqFile, 'utf8'));
        const nativeAnswers = [...nativeDom.window.document.querySelectorAll('main details')];
        expectedFaqAnswers = nativeAnswers.length;
        const actualAnswers = new Set([...document.querySelectorAll('main details')].map(node => plain(node.textContent)));
        for (const answer of nativeAnswers.slice(0, Math.max(0, nativeAnswers.length - researchFaqs.length))) if (!actualAnswers.has(plain(answer.textContent))) add('support-faq', row.url, 'Current support answer changed or omitted: ' + plain(answer.querySelector('summary')?.textContent));
        nativeDom.window.close();
      }
    }
    const payload = document.getElementById('pure-commerce-data');
    if (payload) {
      try {
        let data = JSON.parse(payload.textContent);
        if (data.source) {
          const match = /^\/assets\/pure-design\/catalog-data\.([a-f0-9]{16})\.js$/.exec(data.source);
          if (!match) throw Error('Invalid catalog location');
          const source = fs.readFileSync(path.join(out, data.source), 'utf8');
          if (digest(source) !== match[1]) throw Error('Catalog content differs from its fingerprint');
          data = readCatalogAsset(source);
        }
        for (const product of data.products || []) for (const variant of product.variants || []) {
          if (variant.image) asset(variant.image, row.url, row.url);
          for (const candidate of (variant.srcset || '').split(', ').filter(Boolean)) asset(candidate.split(' ')[0], row.url, row.url);
        }
      } catch { add('commerce-payload', row.url, 'The commerce JSON payload is invalid.'); }
    }
    dom.window.close();
    yield;
  }
  // Loaded stylesheets may reference other stylesheets, fonts, and background images.
  for (const [file, info] of assets) {
    const css = fs.readFileSync(file, 'utf8');
    for (const match of css.matchAll(/url\(\s*["']?([^\s)"']+)["']?\s*\)/g)) asset(match[1], info.url, info.route);
    for (const match of css.matchAll(/@import\s+["']([^"']+)["']/g)) asset(match[1], info.url, info.route);
  }
  const exactRedirects = new Map((config.redirects || []).filter(rule => !rule.source.includes(':') && !rule.source.includes('*')).map(rule => [rule.source.replace(/\/$/,'') || '/', rule.destination]));
  const extraPages = new Map();
  function targetFor(route, visited = new Set()) {
    if (visited.has(route)) return null;
    visited.add(route);
    if (pages.has(route)) return pages.get(route);
    if (exactRedirects.has(route)) {
      const destination = localUrl(exactRedirects.get(route), route);
      if (!destination) return {external: true};
      return targetFor(asRoute(destination.href), visited);
    }
    const rewrite = (config.rewrites || []).find(rule => rule.source === route) || (config.rewrites || []).find(rule => {
      const wildcard = /^(.+)\/:[a-zA-Z][a-zA-Z0-9_]*\*$/.exec(rule.source);
      return wildcard && (route === wildcard[1] || route.startsWith(wildcard[1] + '/'));
    });
    const rewritten = rewrite?.destination;
    const file = fileForPath(rewritten || route);
    if (!file) {
      if (route.startsWith('/api/') && fs.existsSync(path.join(root, route.slice(1) + '.js'))) return {dynamic: true};
      return null;
    }
    if (!/\.html?$/i.test(file)) return {file};
    if (!extraPages.has(file)) {
      const dom = new JSDOM(fs.readFileSync(file, 'utf8'));
      extraPages.set(file, {file, ids: new Set([...dom.window.document.querySelectorAll('[id]')].map(node => node.id))});
      dom.window.close();
    }
    return extraPages.get(file);
  }
  for (const link of links) {
    const target = targetFor(link.pathname);
    if (!target) { add('internal-link-missing', link.from, 'Unresolved internal destination: ' + link.pathname); continue; }
    if (link.raw === '#' && !link.dynamic) add('empty-anchor', link.from, 'An anchor points only to # and has no explicit action.');
    if (link.hash && link.hash !== '#' && !link.hash.startsWith('#:~:text=') && target.ids) {
      let fragment;
      try { fragment = decodeURIComponent(link.hash.slice(1)); } catch { fragment = link.hash.slice(1); }
      if (!target.ids.has(fragment)) add('anchor-missing', link.from, 'Missing target anchor: ' + link.pathname + '#' + fragment);
    }
  }
  totals.regionalVariantOffers = require('./verify-regional-offers.cjs').verifyRegionalOffers(out,catalog,config.rewrites,ORIGIN,add);
  const requiredTotals = {
    products: catalog.length,
    variants: catalog.reduce((count, product) => count + product.variants.length, 0),
    supplierReports: reportData.reports.length,
    wbsLabels: reportData.reports.filter(report => report.supplier_id === 'wbspeptide' && report.verification_status === 'supplier_original_inspected_lab_confirmation_unavailable').length,
    glossaryTerms: terms.length,
    ...(expectedFaqAnswers === null ? {} : {faqAnswers: expectedFaqAnswers}),
    relatedProductLinks: expectedRelatedProductLinks
  };
  for (const [key, expected] of Object.entries(requiredTotals)) if (totals[key] !== expected) add('preservation-count', null, key + ': expected ' + expected + ', found ' + totals[key] + '.');
  let sitemapUrls = [];
  try {
    const dom = new JSDOM(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), {contentType: 'application/xml'});
    sitemapUrls = [...dom.window.document.querySelectorAll('url > loc')].map(node => node.textContent.trim());
    dom.window.close();
  } catch (error) { add('sitemap-parse', null, error.message); }
  const expectedSitemap = rows.filter(row => row.indexable).map(row => ORIGIN + row.url);
  if (new Set(sitemapUrls).size !== sitemapUrls.length) add('sitemap-duplicates', null, 'The sitemap contains duplicate canonical URLs.');
  for (const url of expectedSitemap) if (!sitemapUrls.includes(url)) add('sitemap-missing', asRoute(url), 'Indexable canonical is absent from the sitemap.');
  for (const url of sitemapUrls) if (!expectedSitemap.includes(url)) add('sitemap-unexpected', asRoute(url), 'Sitemap URL is not an indexable release canonical: ' + url);
  if (manifest.indexableCanonicalPages !== expectedSitemap.length) add('canonical-count', null, 'The manifest canonical count disagrees with its indexable records.');
  const canonicalTargets = rows.filter(row => row.indexable).map(row => row.canonical);
  if (new Set(canonicalTargets).size !== canonicalTargets.length || rows.some(row => row.indexable && row.canonical !== row.url)) add('canonical-duplicates', null, 'Indexable records must be unique self-canonical pages.');
  try {
    const dom = new JSDOM(fs.readFileSync(path.join(out, 'research-guides.xml'), 'utf8'), {contentType: 'application/xml'});
    const items = [...dom.window.document.querySelectorAll('channel > item')];
    totals.rssItems = items.length;
    const itemMap = new Map(items.map(item => [item.querySelector('link')?.textContent, item]));
    if (itemMap.size !== items.length) add('rss-duplicates', null, 'The RSS feed contains duplicate links.');
    for (const guide of guides) {
      const item = itemMap.get(ORIGIN + guide.route);
      if (!item) { add('rss-guide-missing', guide.route, 'One of the 12 current guides is absent from RSS.'); continue; }
      if (item.querySelector('title')?.textContent !== guide.title || item.querySelector('description')?.textContent !== guide.description || !Number.isFinite(Date.parse(item.querySelector('pubDate')?.textContent))) add('rss-original-metadata', guide.route, 'The original guide title, description or publication date was not retained.');
    }
    const expectedLinks = new Map(rows.filter(row => row.indexable && row.url.startsWith('/research-documentation/'))
      .map(row => [ORIGIN + row.url, ORIGIN + row.url]));
    for (const resource of [...tools, glossary]) {
      const link = ORIGIN + resource.route;
      expectedLinks.set(link, link);
      const item = itemMap.get(link);
      if (item?.querySelector('title')?.textContent !== resource.title ||
          item?.querySelector('description')?.textContent !== resource.description ||
          !Number.isFinite(Date.parse(item?.querySelector('pubDate')?.textContent))) {
        add(resource === glossary ? 'rss-glossary' : 'rss-calculator', resource.route, 'Missing or outdated resource metadata in RSS.');
      }
    }
    for (const [route, target] of Object.entries(consolidation.redirects)) expectedLinks.set(ORIGIN + target, ORIGIN + route);
    for (const [link, guid] of expectedLinks) {
      if (!itemMap.has(link)) add('rss-new-guide-missing', asRoute(guid), 'Published guide or archived chapter is absent from RSS.');
    }
    for (const [url, item] of itemMap) {
      const identity = item.querySelector('guid');
      const guid = identity?.textContent;
      const dates = item.querySelectorAll('pubDate');
      if (dates.length !== 1 || !Number.isFinite(Date.parse(dates[0].textContent))) {
        add('rss-date', asRoute(url), 'Each RSS item needs one valid publication date.');
      }
      const [page, anchor] = (url || '').split('#');
      if (!expectedSitemap.includes(page) || expectedLinks.get(url) !== guid || consolidation.destination(guid) !== url ||
          (anchor && !pages.get(asRoute(page))?.ids.has(anchor))) {
        add('rss-noncanonical', asRoute(url), 'RSS must point to a canonical research resource or its exact chapter: ' + url);
      }
      if (!item.querySelector('title')?.textContent || !item.querySelector('description')?.textContent ||
          !guid || identity.getAttribute('isPermaLink') !== String(guid === url)) {
        add('rss-item', asRoute(url), 'RSS item title, description or permalink is invalid.');
      }
    }
    if (manifest.rssItems !== items.length) add('rss-count', null, 'RSS item count differs from the release manifest.');
    dom.window.close();
  } catch (error) { add('rss-parse', null, error.message); }
  const protectedSources = checkGit ? verifyProtectedSources(root, add) : {status: 'not-requested'};
  const errors = collector.values();
  return {ok: errors.length === 0, counts: {...totals, canonicalPages: expectedSitemap.length, localAssetsChecked: existingFiles.size, internalLinksChecked: links.length}, protectedSources, errors};
}

// Preserve the synchronous API for programmatic callers.
function verifyRelease(options) {
  const pages = verifyPages(options);
  let step;
  do { step = pages.next(); } while (!step.done);
  return step.value;
}

async function main() {
  // Give jsdom a chance to release closed documents between pages. Otherwise
  // pending events retain the entire storefront until all checks finish.
  const pages = verifyPages({checkGit: process.argv.includes('--check-baseline')});
  let step = pages.next();
  while (!step.done) {
    await new Promise(resolve => setImmediate(resolve));
    step = pages.next();
  }
  const report = step.value;
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

module.exports = {verifyRelease, inspectPage, issueCollector, localUrl, pageFile, verifyHomepagePublication};
