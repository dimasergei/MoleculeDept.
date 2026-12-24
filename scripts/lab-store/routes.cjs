'use strict';

// Final route table for the current storefront. The build steps before this one
// still expect the full earlier table, so it is kept as an input file and put
// back at the start of every build. Nothing here changes an API or payment route.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const legacyFile = path.join(root, 'config/legacy-routes.json');
const configFile = path.join(root, 'vercel.json');

const nativePages = {'/privacy-choices': '/privacy-choices.html', '/account': '/account.html', '/monthly-orders': '/monthly-orders.html', '/gift-cards': '/gift-cards.html'};
const accountRoutes = new Set(['/account', '/account/:path*', '/my-account', '/my-account/:path*']);
const moved = {
  '/shop': '/peptides', '/collection-directory': '/peptides', '/volume-pricing': '/peptides', '/search': '/peptides', '/gifts': '/peptides', '/start': '/peptides',
  '/coas': '/lab-reports', '/testing-process': '/lab-reports', '/contact': '/support', '/customer-care': '/support', '/faq': '/support', '/local': '/support',
  '/service-directory': '/support', '/payment-options': '/commercial-terms', '/guest-interac-pay.html': '/support', '/about': '/', '/delivery': '/shipping-policy', '/buying-in-the-united-states': '/shipping-policy',
  '/shipping-protection': '/shipping-policy', '/store-terms': '/terms-and-conditions', '/store-privacy': '/privacy-policy', '/data-privacy-request': '/privacy-choices',
  '/cart': '/checkout', '/memberships': '/membership-terms', '/partner-program': '/partner-terms', '/bulk-orders/checkout': '/account', '/subscribe-and-save': '/monthly-orders',
  '/subscribe-and-save/checkout': '/monthly-orders', '/rewards': '/account', '/spin-and-save': '/peptides', '/programmes/partner-enrolment': '/partner-terms', '/programmes/partner-terms': '/partner-terms', '/programmes/wholesale-brief': '/peptides', '/programmes/volume-estimate': '/peptides', '/research-builder': '/peptides', '/research-checkout': '/peptides'
};
// Every address answered by an API stays, except the two retired catalog searches.
const functional = row => accountRoutes.has(row.source) || row.destination.startsWith('/api/') && !row.destination.includes('?catalog_view=');
const redirect = (source, destination) => ({source, destination, statusCode: 301});

function transform(legacy, {pages, products, retired}) {
  const config = structuredClone(legacy);
  const kept = new Set([...pages, ...Object.keys(nativePages)]);
  const current = new Set(products);
  // Follow a legacy destination to a page that still exists, or return nothing.
  function resolve(target) {
    const route = target.replace(/[?#].*$/, '').replace(/(.)\/$/, '$1');
    if (kept.has(route) || /^\/(?:account|my-account)(?:\/|$)/.test(route)) return target;
    if (moved[route]) return moved[route];
    const product = route.match(/^\/(?:ca\/)?product\/([^/]+)/);
    if (product) return current.has(product[1]) ? '/product/' + product[1] : /^bac-(?:3|10)$/.test(product[1]) ? '/product/bacteriostatic-water' : '/peptides';
    if (/^\/(?:shop|series|collections|catalog|assortment|lab-catalog)(?:\/|$)/.test(route)) return '/peptides';
    if (/^\/(?:ca|fr)$/.test(route)) return '/';
    if (/^\/delivery\//.test(route)) return '/shipping-policy';
    return '';
  }
  const rows = new Map();
  const add = (source, destination) => {if (destination && source !== destination && !rows.has(source)) rows.set(source, redirect(source, destination));};
  for (const [source, destination] of Object.entries(moved)) add(source, destination);
  for (const id of products) {add('/ca/product/' + id, '/product/' + id); add('/product/' + id + '/view', '/product/' + id);}
  for (const id of ['bac-3', 'bac-10']) {add('/product/' + id, '/product/bacteriostatic-water'); add('/ca/product/' + id, '/product/bacteriostatic-water');}
  for (const id of retired) add('/product/' + id, '/peptides');
  for (const row of legacy.redirects) {
    // Pattern rows named the earlier pages. The rules below replace them.
    if (row.has || /[:(*]/.test(row.source) || kept.has(row.source) || row.source === '/') continue;
    add(row.source, resolve(row.destination));
  }
  for (const [source, destination] of [['/product/:slug/view', '/product/:slug'], ['/ca', '/'], ['/fr', '/'], ['/ca/:path*', '/peptides'], ['/shop/:path*', '/peptides'], ['/series/:path*', '/peptides'],
    ['/collections/:path*', '/peptides'], ['/catalog/:path*', '/peptides'], ['/assortment/:path*', '/peptides'], ['/lab-catalog/:path*', '/peptides'], ['/delivery/:path*', '/shipping-policy'], ['/coas/:path*', '/lab-reports']])
    add(source, destination);
  // Older links and typed addresses with a trailing slash or .html.
  const names = [...pages.filter(route => /^\/[a-z-]+$/.test(route) && route !== '/404').map(route => route.slice(1)), 'monthly-orders', 'gift-cards'].join('|');
  for (const ending of ['/', '.html']) {add(`/:page(${names})${ending}`, '/:page'); add('/product/:slug' + ending, '/product/:slug');}
  config.redirects = [...rows.values()];
  const own = pages.filter(route => route !== '/404').map(route => ({source: route, destination: route === '/' ? '/index.html' : route + '.html'}));
  config.rewrites = [...own, {source: '/privacy-choices', destination: nativePages['/privacy-choices']}, {source: '/monthly-orders', destination: nativePages['/monthly-orders']},
    {source: '/gift-cards', destination: nativePages['/gift-cards']}, ...legacy.rewrites.filter(functional)];
  config.headers = [...legacy.headers.filter(row => !/^\/__pure_|^\/product\/:productSlug\/view/.test(row.source)),
    {source: '/assets/lab-store/:file([a-zA-Z0-9_-]+\\.[a-f0-9A-Z]{8,16}\\.(?:css|js))', headers: [{key: 'Cache-Control', value: 'public, max-age=31536000, immutable'}]},
    // Another website must never show the card form inside its own page.
    {source: '/pay', headers: [{key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'"}, {key: 'Cache-Control', value: 'no-store'}, {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'}]},
    {source: '/:page(monthly-orders|gift-cards|membership-terms|partner-terms)', headers: [{key: 'X-Robots-Tag', value: 'noindex, follow'}]}];
  if (config.redirects.length + config.rewrites.length + config.headers.length > 1900) throw Error('Too many routes for one deployment');
  return config;
}
const readLegacy = () => JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
if (require.main === module && process.argv[2] === '--restore') fs.copyFileSync(legacyFile, configFile);
module.exports = {transform, readLegacy, configFile};
