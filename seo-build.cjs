'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { localBusinessSchema } = require('./scripts/local-presence-build.cjs');
const { productTitle, catalogDescription } = require('./lib/product-static-content.cjs');
const { documentationPages } = require('./lib/research-guides.cjs');
const { glossary } = require('./lib/research-glossary.cjs');
const { toolPages } = require('./lib/research-tools.cjs');
const { documentationSchema } = require('./scripts/research-guides-build.cjs');
const { collectionPages, collectionSchema } = require('./scripts/catalog-collections-build.cjs');
const { skuKey } = require('./lib/commerce-eligibility.js');
const {storefrontStock} = require('./lib/product-availability.cjs');
const { organizationSchema } = require('./lib/business-profile.cjs');
const pricing = require('./display-pricing.js');
const {languageForRoute} = require('./lib/public-markets.cjs');
const resourcePages = [...documentationPages, glossary, ...toolPages];
const documentation = new Map(resourcePages.map(page => [page.route, page]));
const collections = new Map(collectionPages.map(page => [page.route, page]));

const pages = {
  '/': [
    'Research Peptides & Lab Reports',
    'Compare research peptides by vial size and check supplier lab reports. See shipping options for the United States and Canada.'
  ],
  '/shop': [
    'Research Catalog for Peptides, Blends & Laboratory Supplies',
    'Browse the complete PURE catalog of research peptides, premixed blends and laboratory supplies. Check strengths, documentation and ordering options.'
  ],
  '/coas': [
    'Lab Testing & Certificates of Analysis',
    'Find supplier certificates of analysis for laboratory research products, match the reported sample and lot, and open available original documents.'
  ],
  '/about': [
    'About PURE and Its Research Materials',
    'Meet PURE in Waterloo, Ontario. Explore our research-material catalog, documentation approach, US and Canadian carrier shipping, and customer support.'
  ],
  '/contact': [
    'Contact Support',
    'Contact PURE about a research compound, supplier documentation, an order or delivery.'
  ],
  '/local': [
    'Research Peptides in Waterloo – Shipping Information',
    'Review carrier shipping for Waterloo, Ontario. Check sizes and lot documentation, then enter your shipping address at checkout for rates.'
  ],
  '/bulk-orders': [
    'Bulk Research Orders & Volume Pricing',
    'Review volume pricing and select compounds, strengths and quantities for your laboratory’s bulk research order.'
  ],
  '/subscribe-and-save': [
    'Subscribe & Save on Research Orders',
    'Review recurring order savings, delivery terms and available compounds. Build a monthly research order and manage eligible changes.'
  ],
  '/memberships': [
    'Membership Benefits & Terms',
    'Compare PURE membership benefits, prepaid terms and available savings for research orders. Manage your membership through your account.'
  ],
  '/partner-program': [
    'Partner Program',
    'Review partner eligibility and terms, apply to the PURE Partner Program and access your partner account.'
  ],
  '/gift-cards': [
    'Gift Cards',
    'Choose a PURE gift card for eligible research orders. Review available values, delivery information and redemption terms.'
  ],
  '/track-order': [
    'Track Your PURE Order',
    'Look up shipment updates for a PURE order using your order confirmation details.'
  ],
  '/faq': [
    'Frequently Asked Questions',
    'Find answers about laboratory reports, purity, research calculations, research-use-only orders, shipping, account features and PURE support.'
  ],
  ...Object.fromEntries(resourcePages.map(page => [page.route, [page.title, page.description]])),
  ...Object.fromEntries(collectionPages.map(page => [page.route, [page.title, page.description]])),
  '/commercial-terms': [
    'Commercial Order Terms',
    'Read the payment, ordering and fulfillment terms that apply to PURE research orders.'
  ],
  '/corrections-policy': [
    'Corrections Policy',
    'See how to report a potential error in PURE product information or documentation and how corrections are handled.'
  ],
  '/medical-disclaimer': [
    'Research Use and Medical Disclaimer',
    'Read the limitations on use for PURE laboratory research materials and the information published on this site.'
  ],
  '/membership-terms': [
    'Membership Terms',
    'Review the rules for PURE memberships, qualifying benefits and access to your membership account.'
  ],
  '/partner-terms': [
    'Partner Program Terms',
    'Read the eligibility, disclosure and participation terms for the PURE Partner Program.'
  ],
  '/payment-options': [
    'Payment Options for PURE Orders',
    'Review payment information for PURE research orders. Available methods and applicable currency are shown at checkout.'
  ],
  '/privacy-policy': [
    'Privacy Policy',
    'Learn how PURE handles information provided when you browse, contact support, create an account or place an order.'
  ],
  '/refund-policy': [
    'Returns and Refund Policy',
    'Read PURE’s published return and refund conditions and learn how to contact support about an order issue.'
  ],
  '/research-use-policy': [
    'Research Use Only Policy',
    'Review PURE’s research-use-only policy, purchaser eligibility and restrictions on the use of laboratory materials.'
  ],
  '/shipping-policy': [
    'Shipping and Delivery Policy',
    'Review shipping destinations, service availability, dispatch information and tracking details for PURE research orders.'
  ],
  '/shipping-protection': [
    'Shipping Protection Terms',
    'Read the conditions and claim process for optional shipping protection on eligible PURE orders.'
  ],
  '/terms-and-conditions': [
    'Website Terms and Conditions',
    'Read the terms for using PURE’s website, ordering research-use-only materials and accessing account features.'
  ],
  '/spin-and-save': ['Spin & Save', 'View the availability and terms of the PURE Spin & Save promotion.'],
  '/404': ['Page Not Found', 'Find your way back to the PURE catalog or contact support about an unavailable page.']
};

const schemaContext = 'https://schema.org';
const brandArtwork = '/assets/pure-packaging-studio.webp';
const homeShare = {
  image: '/assets/pure-link-preview.jpeg',
  alt: 'White PURE wordmark and three-slash logo on black',
  width: 1024,
  height: 1024
};
const noindex = new Set(['/404', '/spin-and-save', '/track-order']);
const pixelRoutes = new Set(['/', '/shop', '/bulk-orders', '/coas', '/about']);
const pixelPageViewTag = String.raw`<script id="pure-meta-pixel">
(function () {
  'use strict';
  const pixelId = '967677362888639';
  const routes = new Set(${JSON.stringify([...pixelRoutes])});
  function eligiblePage(url) {
    const route = url.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
    return routes.has(route) && !url.hash && Array.from(url.searchParams).every(([key, value]) =>
      key === 'fbclid' && /^[A-Za-z0-9_-]{1,300}$/.test(value));
  }
  if (location.origin !== 'https://getpurelabs.com' || !eligiblePage(new URL(location.href)) ||
      navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
  if (document.referrer) {
    const referrer = new URL(document.referrer);
    if (referrer.origin === location.origin && !eligiblePage(referrer)) return;
  }

  if (!window.fbq) {
    const pixel = function () {
      if (pixel.callMethod) pixel.callMethod.apply(pixel, arguments);
      else pixel.queue.push(arguments);
    };
    pixel.push = pixel;
    pixel.loaded = true;
    pixel.version = '2.0';
    pixel.disablePushState = true;
    pixel.queue = [];
    window.fbq = window._fbq = pixel;

    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }
  window.fbq('set', 'autoConfig', false, pixelId);
  window.fbq('init', pixelId);
  window.fbq('trackSingle', pixelId, 'PageView');
}());
</script>`;
const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const escape = value => String(value).replace(/[&<>"']/g, character => entities[character]);
const textOf = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();

function visibleFAQs(main, canonical) {
  const questions = new Map();
  for (const details of main?.querySelectorAll('details') || []) {
    if (details.closest('[hidden], [aria-hidden="true"], template')) continue;
    const summary = details.querySelector(':scope > summary');
    const question = textOf(summary);
    if (!question.endsWith('?') || questions.has(question)) continue;
    const response = details.cloneNode(true);
    response.querySelector('summary')?.remove();
    for (const hidden of response.querySelectorAll('script, style, [hidden], [aria-hidden="true"]')) hidden.remove();
    const answer = textOf(response);
    if (answer) questions.set(question, {'@type': 'Question', name: question, acceptedAnswer: {'@type': 'Answer', text: answer}});
  }
  if (questions.size) return {'@type': 'FAQPage', '@id': canonical + '#faq', mainEntity: [...questions.values()]};
}

function breadcrumbs(route, name, origin) {
  const chain = [['Home', '/']];
  if (route.startsWith('/product/') || route.startsWith('/collections/')) chain.push(['Research Catalog', '/shop']);
  chain.push([name, route]);
  return {
    '@type': 'BreadcrumbList', '@id': origin + route + '#breadcrumbs',
    itemListElement: chain.map(([label, url], index) => ({
      '@type': 'ListItem', position: index + 1, name: label, item: origin + url
    }))
  };
}

function productSchema(product, canonical, currency, imageForVariant, brand) {
  if(!['USD','CAD'].includes(currency))throw Error('Unsupported offer currency');
  const groupID = product.sku_code && !/\p{White_Space}/u.test(product.sku_code)
    ? product.sku_code
    : product.id;
  const seen = new Set();
  const variants = product.variants.map(variant => {
    if (!variant.size || !Number.isFinite(variant.price) || variant.price < 0) {
      throw new Error('Invalid catalog variant for ' + product.id);
    }
    const sku = skuKey(product.id, variant.size);
    if (!sku || seen.has(sku)) throw new Error('Invalid or duplicate variant SKU for ' + product.id);
    seen.add(sku);
    const url = product.variants.length === 1 ? canonical : canonical + '?size=' + encodeURIComponent(variant.size);
    const usdCents = Math.round(variant.price * 100);
    const displayCents = currency === 'CAD' ? pricing.cadCents(usdCents) : usdCents;
    const image = typeof imageForVariant === 'function' ? imageForVariant(variant) : imageForVariant;
    const stock = storefrontStock(product.id,variant).stock;
    const availability = {in_stock:'https://schema.org/InStock',out_of_stock:'https://schema.org/OutOfStock'}[stock];
    return {
      '@type': 'Product', '@id': url + '#product', name: product.name + ' ' + variant.size,
      sku, size: variant.size, description: product.blurb, brand: {'@type': 'Brand', name: brand},
      url, ...(image ? {image} : {}), ...(availability ? {offers: {
        '@type': 'Offer', '@id': url + '#offer', name: product.name + ' ' + variant.size,
        price: (displayCents / 100).toFixed(2), priceCurrency: currency, url,
        availability
      }} : {})
    };
  });
  if (!variants.length) throw new Error('Missing catalog variants for ' + product.id);
  if (variants.length === 1) return variants[0];
  return {
    '@type': 'ProductGroup', '@id': canonical + '#product-group', name: product.name,
    productGroupID: groupID, variesBy: ['https://schema.org/size'],
    description: product.blurb, brand: {'@type': 'Brand', name: brand}, url: canonical,
    hasVariant: variants
  };
}

function siteSchema(site, home, searchRoute) {
  const organization = organizationSchema(site);
  const website = {'@type': 'WebSite', '@id': home + '#website', name: site.name, alternateName: new URL(home).hostname, url: home, publisher: {'@id': organization['@id']}};
  if (searchRoute) website.potentialAction = {
    '@type': 'SearchAction', target: {'@type': 'EntryPoint', urlTemplate: home + 'shop/browse?q={search_term_string}'},
    'query-input': 'required name=search_term_string'
  };
  return [organization, website];
}

function applyHead(source, dom, markup) {
  const head = dom.window.document.head;
  const location = dom.nodeLocation(head);
  if (!location?.endTag) throw new Error('Expected an explicit head closing tag');
  const owned = [];
  for (const tag of head.children) {
    const key = (tag.getAttribute('name') || tag.getAttribute('property') || '').toLowerCase();
    if (tag.localName === 'title' ||
      (tag.localName === 'meta' && /^(?:description$|robots$|og:|twitter:)/.test(key)) ||
      (tag.localName === 'link' && tag.relList.contains('canonical')) ||
      (tag.localName === 'script' && !tag.hasAttribute('src') && tag.type === 'application/ld+json')) {
      owned.push(dom.nodeLocation(tag));
    }
  }
  // Slice the original source rather than serializing the DOM. Every unowned byte,
  // including inline JS, styles, head ordering, preload attributes and the body, survives.
  const segments = [];
  let cursor = 0;
  for (const node of owned) {
    segments.push(source.slice(cursor, node.startOffset));
    cursor = node.endOffset;
  }
  segments.push(source.slice(cursor, location.endTag.startOffset), markup, source.slice(location.endTag.startOffset));
  return segments.join('');
}

function buildHeadSEO(out, site) {
  const origin = new URL(site.origin).origin;
  for (const name of ['pure-google-tag.js', 'merchant-landing.html', 'product-schema.js']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(out, name));
  }
  const currency = (site.currency.defaultDisplay || pricing.defaultCurrency).toUpperCase();
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'lib', 'catalog.json'), 'utf8'));
  const products = new Map(catalog.map(product => [product.id, product]));
  const manifest = require('./assets/products-pure/manifest.json');
  const images = new Map(manifest.map(image => [image.product_id + ':' + image.size, '/' + image.file]));
  const searchRoute = require('./vercel.json').rewrites?.some(rule => rule.source === '/shop/browse');
  const indexed = new Set();
  for (const artwork of [brandArtwork, homeShare.image]) {
    if (!fs.existsSync(path.join(out, artwork))) throw new Error('Missing release social artwork ' + artwork);
  }
  const meta = (attr, key, value) => '<meta ' + attr + '="' + key + '" content="' + escape(value) + '">';

  for (const relative of fs.readdirSync(out, {recursive: true}).filter(file => file.endsWith('.html'))) {
    const route = relative === 'index.html' ? '/' : '/' + relative.replace(/\/index\.html$/, '').replace(/\.html$/, '');
    const product = route.startsWith('/product/') && products.get(route.slice('/product/'.length));
    if (!product && !Object.hasOwn(pages, route)) continue;
    const file = path.join(out, relative);
    const source = fs.readFileSync(file, 'utf8');
    const dom = new JSDOM(source, {includeNodeLocations: true});
    try {
      const document = dom.window.document;
      const main = document.querySelector('main');
      const canonical = origin + route;
      const guide = documentation.get(route);
      const collection = collections.get(route);
      const label = product
        ? product.name + (product.variants.length === 1 ? ' ' + product.variants[0].size : '')
        : pages[route][0];
      const title = product ? productTitle(product,site.name) : route === '/' ? site.name + ' — ' + label : label + ' | ' + site.name;
      const description = product
        ? catalogDescription(product)
        : pages[route][1];
      const graph = [];
      if (route === '/') graph.push(...siteSchema(site, origin + '/', searchRoute));
      else if (guide) graph.push(...documentationSchema(guide, site));
      else if (!noindex.has(route)) graph.push(breadcrumbs(route, label, origin));
      if (collection) graph.push(...collectionSchema(collection, site));
      if (route === '/shop') graph.push({
        '@type': 'CollectionPage', '@id': canonical + '#catalog', url: canonical,
        name: label, description, inLanguage: languageForRoute(route),
        isPartOf: {'@id': origin + '/#website'}, breadcrumb: {'@id': canonical + '#breadcrumbs'}
      });
      if (route === '/about') graph.push({
        '@type': 'AboutPage', '@id': canonical + '#about', url: canonical,
        name: title, description,
        about: {'@type': 'Organization', '@id': origin + '/#organization', name: site.name, url: origin + '/'}
      });
      if (['/about','/refund-policy'].includes(route)) graph.push(organizationSchema(site));
      if (route === '/local') {
        const business = localBusinessSchema(site);
        if (business) graph.push(business);
      }
      if (product) {
        const imageForVariant = variant => {
          const image = images.get(product.id + ':' + variant.size);
          return image && fs.existsSync(path.join(out, image)) ? origin + image : null;
        };
        graph.push(productSchema(product, canonical, currency, imageForVariant, site.name));
      }
      const faq = visibleFAQs(main, canonical);
      if (faq && !noindex.has(route) && !graph.some(node => node['@type'] === 'FAQPage')) graph.push(faq);
      const tags = ['<title>' + escape(title) + '</title>', meta('name', 'description', description)];
      if (route === '/' && site.googleSiteVerification && ![...document.head.querySelectorAll('meta[name="google-site-verification"]')].some(tag => tag.content === site.googleSiteVerification)) {
        tags.push(meta('name', 'google-site-verification', site.googleSiteVerification));
      }
      if (route === '/' && site.bingSiteVerification && ![...document.head.querySelectorAll('meta[name="msvalidate.01"]')].some(tag => tag.content === site.bingSiteVerification)) {
        tags.push(meta('name', 'msvalidate.01', site.bingSiteVerification));
      }
      if (route === '/' && site.peptidesLookupSiteVerification && ![...document.head.querySelectorAll('meta[name="peptideslookup-site-verification"]')].some(tag => tag.content === site.peptidesLookupSiteVerification)) {
        tags.push(meta('name', 'peptideslookup-site-verification', site.peptidesLookupSiteVerification));
      }
      if (route !== '/404') tags.push('<link rel="canonical" href="' + escape(canonical) + '">');
      if (noindex.has(route)) tags.push(meta('name', 'robots', 'noindex, follow'));
      else {
        indexed.add(route);
        if (guide?.figure) tags.push(meta('name', 'robots', 'max-image-preview:large'));
      }
      const share = route === '/' || guide ? {...(guide?.figure || homeShare), title} : {
        title, image: brandArtwork, alt: 'Black PURE packaging on a white background'
      };
      const imageURL = origin + share.image;
      const openGraph = {
        'og:type': product ? 'product' : guide?.published && guide.route !== glossary.route ? 'article' : 'website', 'og:url': canonical, 'og:title': share.title,
        'og:description': description, 'og:site_name': site.name, 'og:image': imageURL,
        'og:image:alt': share.alt
      };
      if (route === '/' || guide?.figure) Object.assign(openGraph, {
        'og:image:type': share.type || 'image/jpeg', 'og:image:width': share.width, 'og:image:height': share.height
      });
      for (const [key, value] of Object.entries(openGraph)) tags.push(meta('property', key, value));
      for (const [key, value] of Object.entries({
        'twitter:card': 'summary_large_image', 'twitter:title': share.title,
        'twitter:description': description, 'twitter:image': imageURL, 'twitter:image:alt': share.alt
      })) tags.push(meta('name', key, value));
      if (graph.length) {
        const schema = JSON.stringify({'@context': schemaContext, '@graph': graph}).replace(/</g, '\\u003c');
        tags.push('<script type="application/ld+json">' + schema + '</script>');
      }
      // Reserve the first viewport while the report browser loads.
      if (route === '/coas' && !document.head.querySelector('style[data-pure-coa-space]')) {
        tags.push('<style data-pure-coa-space>#ap-main{min-block-size:100vh}</style>');
      }
      if (route === '/' && !document.head.querySelector('#pure-home-google-install')) {
        // Keep the vendor script inert until the local loader checks privacy preferences and URL eligibility.
        tags.push('<template id="pure-home-google-install"><script async src="https://www.googletagmanager.com/gtm.js?id=GTM-P526ZF8Q"></script></template>');
      }
      if ((product || pixelRoutes.has(route)) && !document.head.querySelector('script[src="/pure-google-tag.js"]')) {
        tags.push('<script src="/pure-google-tag.js" defer' + (product ? ' data-product-page' : '') + '></script>');
      }
      if (pixelRoutes.has(route) && !document.head.querySelector('#pure-meta-pixel')) {
        tags.push(pixelPageViewTag);
      }
      fs.writeFileSync(file, applyHead(source, dom, tags.join('')));
    } finally {
      dom.window.close();
    }
  }
  const urls = [...indexed].sort();
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  for (const route of urls) {
    const modified = documentation.get(route)?.modified;
    xml.push('  <url><loc>' + escape(origin + route) + '</loc>' + (modified ? '<lastmod>' + escape(modified) + '</lastmod>' : '') + '</url>');
  }
  fs.writeFileSync(path.join(out, 'sitemap.xml'), [...xml, '</urlset>', ''].join('\n'));
  return urls;
}

module.exports = {buildHeadSEO, productSchema};
