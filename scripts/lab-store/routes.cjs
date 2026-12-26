'use strict';

// Final route table for the current storefront. The build steps before this one
// still expect the full earlier table, so it is kept as an input file and put
// back at the start of every build. Nothing here changes an API or payment route.
const fs = require('node:fs');
const path = require('node:path');
const {origin} = require('../../config/brand.json');
const root = path.resolve(__dirname, '../..');
const legacyFile = path.join(root, 'config/legacy-routes.json');
const configFile = path.join(root, 'vercel.json');

const moved = {
  '/shop': '/peptides', '/collection-directory': '/peptides', '/volume-pricing': '/peptides', '/search': '/peptides', '/gifts': '/peptides', '/start': '/peptides',
  '/coas': '/lab-reports', '/testing-process': '/lab-reports', '/contact': '/support', '/customer-care': '/support', '/faq': '/support', '/local': '/support',
  '/service-directory': '/support', '/payment-options': '/commercial-terms', '/guest-interac-pay.html': '/support', '/delivery': '/shipping-policy', '/buying-in-the-united-states': '/shipping-policy',
  '/shipping-protection': '/shipping-policy', '/store-terms': '/terms-and-conditions', '/store-privacy': '/privacy-policy', '/data-privacy-request': '/privacy-choices',
  '/cart': '/checkout', '/memberships': '/commercial-terms', '/membership-terms': '/commercial-terms', '/gift-cards': '/account', '/gift-cards.html': '/account', '/gift-card': '/account', '/checkout-result': '/account', '/checkout-result.html': '/account', '/partner-program': '/affiliates', '/partner': '/affiliates', '/affiliate': '/affiliates', '/affiliate-program': '/affiliates', '/referral': '/affiliates', '/referrals': '/affiliates', '/bulk-orders/checkout': '/account', '/subscribe-and-save': '/subscriptions', '/monthly-orders': '/subscriptions',
  '/subscribe-and-save/checkout': '/subscriptions', '/rewards': '/account', '/rewards.html': '/account', '/spin-and-save': '/peptides', '/programmes/partner-enrolment': '/affiliates', '/programmes/partner-terms': '/partner-terms', '/programmes/wholesale-brief': '/peptides', '/programmes/volume-estimate': '/peptides', '/research-builder': '/peptides', '/research-checkout': '/peptides',
  '/products': '/peptides', '/coa': '/lab-reports', '/partners': '/affiliates', '/cart/': '/checkout', '/login': '/account/login', '/signup': '/account/signup', '/about-us': '/about', '/privacy': '/privacy-policy', '/terms': '/terms-and-conditions', '/shipping': '/shipping-policy', '/returns': '/refund-policy', '/refunds': '/refund-policy',
  '/index.html': '/', '/blog': '/reference', '/journal': '/reference', '/guides': '/reference', '/learn': '/reference', '/research-glossary': '/reference', '/research-documentation': '/reference', '/research-tools': '/reference/peptide-calculator', '/peptide-calculator': '/reference/peptide-calculator', '/unit-converter': '/reference/peptide-calculator',
  '/bulk': '/reference/wholesale-peptides', '/wholesale': '/reference/wholesale-peptides', '/bulk-orders': '/reference/wholesale-peptides', '/wholesale-bulk-orders': '/reference/wholesale-peptides', '/peptide-companies': '/reference/peptide-companies', '/where-we-ship': '/shipping-policy', '/buying-in-canada': '/shipping-policy', '/locations': '/shipping-policy', '/how-to-buy-research-peptides-in-canada': '/lab-accounts'
};
// The account area was one page with tabs. These tabs went elsewhere.
const tabs = {'/orders': '/account', '/reset-password': '/account/password', '/subscriptions': '/subscriptions', '/stack': '/subscriptions', '/memberships': '/subscriptions', '/wallet': '/account', '/rewards': '/account'};
// Earlier guides, by the page that answers the same question now. The rest go to the reference page.
const answered = {
  '/reference/peptide-coa': ['coa', 'reading-coa', 'reading-a-coa', 'coa-vs-sds', 'batch-numbers', 'batch-numbers-and-lot-labels', 'traceability', 'report-traceability', 'comparing-peptide-lots', 'investigating-mismatched-peptide-records', 'compare-chromatograms', 'reading-a-peptide-mass-spectrum', 'interpreting-lc-uv-and-lc-ms', 'what-confirms-a-peptide-sequence'],
  '/reference/peptide-purity': ['purity', 'purity-identity-and-assay', 'reading-peptide-hplc-area-percent', 'reading-purity-and-potency-results', 'reading-peptide-chromatography-reports', 'measurement-uncertainty-and-detection-limits', 'internal-standards-and-peptide-quantitation'],
  '/reference/peptide-storage': ['cold-chain', 'storage-records-for-research-peptides', 'comparing-peptide-stability-studies', 'evidence-of-peptide-degradation', 'interpreting-peptide-light-exposure-data', 'interpreting-ph-stability-data'],
  '/reference/lyophilized-peptides': ['dry-vial-or-solution-labelling', 'visible-solids-in-peptide-samples', 'reading-peptide-solubility-statements'],
  '/reference/bacteriostatic-water-vs-sterile-water': ['bacteriostatic-water-and-research-diluents'],
  '/reference/tb-500-vs-thymosin-beta-4': ['tb-500-and-thymosin-naming'],
  '/reference/semax-vs-selank': ['selank-and-semax-research-records'],
  '/reference/peptide-testing-labs': ['evaluating-independent-laboratory-reports', 'lab-accreditation-and-scope'],
  '/reference/peptide-calculator': ['unit-converter', 'mass-units-on-labels'],
  '/product/ghk-cu': ['ghk-cu-copper-complex-identity'], '/product/kpv': ['kpv-form-and-sample-identity'], '/product/semax': ['semax-material-identification'], '/product/selank': ['selank-and-tuftsin-material-identity'],
  '/product/epithalon': ['epithalon-research-literature-and-labels'], '/product/bpc-157': ['bpc-157-reading-the-original-research'], '/product/semaglutide': ['semaglutide-identity-and-documentation'], '/product/tirzepatide': ['tirzepatide-material-and-study-identifiers'], '/product/retatrutide': ['retatrutide-research-code-and-receptor-profile'],
  '/research-use-policy': ['research-use', 'research-use-only-and-who-can-order']
};
// Every address answered by an API stays, except the two retired catalog searches.
const functional = row => row.source === '/account/:path*' || row.destination.startsWith('/api/') && !row.destination.includes('?catalog_view=');
const redirect = (source, destination) => ({source, destination, statusCode: 301});
// Sizes of one product that once had pages of their own.
const water = ['bac-3', 'bac-10'];

function transform(legacy, {pages, products, listed}) {
  const config = structuredClone(legacy);
  const kept = new Set(pages);
  const current = new Set(products);
  // Follow a legacy destination to a page that still exists, or return nothing.
  function resolve(target) {
    const route = target.replace(/[?#].*$/, '').replace(/(.)\/$/, '$1');
    if (kept.has(route)) return target;
    if (moved[route]) return moved[route];
    const tab = /^\/(?:my-)?account(\/.*|$)/.exec(route);
    if (tab) return tabs[tab[1]] || '/account' + tab[1];
    const product = route.match(/^\/(?:ca\/)?product\/([^/]+)/);
    if (product) return current.has(product[1]) ? '/product/' + product[1] : water.includes(product[1]) ? '/product/bacteriostatic-water' : '/peptides';
    if (/^\/(?:shop|series|collections|catalog|assortment|lab-catalog)(?:\/|$)/.test(route)) return '/peptides';
    if (/^\/(?:ca|fr)$/.test(route)) return '/';
    if (/^\/(?:delivery|locations)\//.test(route)) return '/shipping-policy';
    return '';
  }
  const rows = new Map();
  const add = (source, destination) => {if (destination && source !== destination && !rows.has(source)) rows.set(source, redirect(source, destination));};
  for (const [source, destination] of Object.entries(moved)) add(source, destination);
  for (const [name, destination] of Object.entries(tabs)) for (const area of ['/account', '/my-account']) add(area + name, destination);
  // Every product the store has ever listed: its own page, the page that took it over, or the catalog.
  const gone = [...new Set([...legacy.redirects, ...legacy.rewrites].map(row => /^\/(?:ca\/)?product\/([a-z0-9-]+)(?:\/|$)/.exec(row.source)?.[1]))].filter(id => id && !current.has(id) && !water.includes(id));
  for (const [ids, destination] of [[products, '/product/:slug'], [water, '/product/bacteriostatic-water'], [gone, '/peptides']]) for (const area of ['/product', '/ca/product']) for (const ending of ['', '/', '.html', '/view'])
    if (ids !== products || area !== '/product' || ending === '/view') add(`${area}/:slug(${ids.join('|')})${ending}`, destination);
  for (const row of legacy.redirects) {
    // Pattern rows named the earlier pages. The rules above and below replace them.
    if (row.has || /[:(*]/.test(row.source) || kept.has(row.source) || row.source === '/' || /^\/(?:ca\/)?product\//.test(row.source)) continue;
    add(row.source, resolve(row.destination));
  }
  // Owner pages of the earlier invoice desk. The build still makes them, but nothing links there.
  add('/admin-payments.html', '/admin-gateways.html');
  add('/admin-operations-overview.html', '/admin-home.html');
  for (const [source, destination] of [['/my-account', '/account'], ['/my-account/:path*', '/account/:path*'], ['/ca', '/'], ['/ca/', '/'], ['/fr', '/'], ['/fr/:path*', '/'], ['/fr/:path*/', '/']]) add(source, destination);
  for (const ending of ['', '/', '.html']) for (const [destination, names] of Object.entries(answered)) add(`/:folder(guides|research-documentation|learn)/:name(${names.join('|')})${ending}`, destination);
  for (const [folders, destination] of [['ca|shop|series|collections|catalog|assortment|lab-catalog', '/peptides'], ['guides|research-documentation|research-library|research-glossary|learn|blog|journal', '/reference'],
    ['research-tools|tools', '/reference/peptide-calculator'], ['delivery|locations', '/shipping-policy'], ['coas', '/lab-reports']]) for (const ending of ['', '/']) add(`/:folder(${folders})/:path*${ending}`, destination);
  // Typed addresses with a trailing slash or .html, one rule for each folder.
  const names = folder => pages.filter(route => route !== '/404' && path.posix.dirname(route) === folder && route !== '/').map(route => path.posix.basename(route)).join('|');
  for (const ending of ['/', '.html']) for (const folder of ['/', '/account', '/product', '/reference', '/compare']) add(`${folder === '/' ? '' : folder}/:page(${names(folder)})${ending}`, (folder === '/' ? '' : folder) + '/:page');
  config.redirects = [...rows.values()];
  const own = pages.filter(route => route !== '/404').map(route => ({source: route, destination: route === '/' ? '/index.html' : route + '.html'}));
  // An assistant that asks for Markdown gets the plain text copy of a listed page at the page's own address.
  const text = (listed || []).map(route => ({source: route, has: [{type: 'header', key: 'accept', value: '.*text/markdown.*'}], destination: route === '/' ? '/index.md' : route + '.md'}));
  config.rewrites = [...text, ...own, ...legacy.rewrites.filter(functional)];
  const header = (source, values) => ({source, headers: Object.entries(values).map(([key, value]) => ({key, value}))});
  const cache = 'public, max-age=31536000, immutable';
  config.headers = [
    // Another website must not show these pages inside its own, and a file is only what its type says.
    header('/(.*)', {Vary: 'Accept', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "frame-ancestors 'self'"}),
    // The canonical link already joins a filtered address to its page, so the earlier noindex rules go.
    ...legacy.headers.filter(row => !row.has && !/^\/(?:__pure_|product\/:productSlug\/view|merchant-landing)/.test(row.source)),
    header('/assets/lab-store/:file([a-zA-Z0-9_-]+\\.[a-f0-9A-Z]{8,16}\\.(?:css|js|woff2))', {'Cache-Control': cache}),
    header('/assets/lab-store/:folder(vials|share|square|cards)/:file*', {'Cache-Control': 'public, max-age=86400, stale-while-revalidate=2592000'}),
    // Card, order and account pages: never stored, never framed, even by this site.
    ...['/pay', '/account', '/account/:path*'].map(source => header(source, {'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'", 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'})),
    // The plain text copy of a page is read in place, not downloaded.
    // It names the page as the original, so a search engine lists that one and not both.
    header('/:page(.*)\\.md', {'Content-Type': 'text/markdown; charset=utf-8', Link: `<${origin}/:page>; rel="canonical"`}),
    header('/index.md', {Link: `<${origin}/>; rel="canonical"`}),
    header('/:page(partner-terms)', {'X-Robots-Tag': 'noindex, follow'}),
    header('/:page((?:admin|studio)-[a-z-]+\\.html)', {'X-Robots-Tag': 'noindex, nofollow'})
  ];
  if (config.redirects.length + config.rewrites.length + config.headers.length > 1900) throw Error('Too many routes for one deployment');
  return config;
}
const readLegacy = () => JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
if (require.main === module && process.argv[2] === '--restore') fs.copyFileSync(legacyFile, configFile);
module.exports = {transform, readLegacy, configFile};
