'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const related = require('./strengthen-related-links.cjs');
const { organizationSchema } = require('../lib/business-profile.cjs');

const origin = 'https://getpurelabs.com';
// Dates of substantive edits in the final guide text. Keep the original
// compilation and review dates separate from these content changes.
const guideEdits = new Map([
  [origin + '/local', '2026-12-16'],
  [origin + '/research-documentation/bpc-157-vs-tb-500', '2026-12-16'],
  [origin + '/research-documentation/coa-vs-sds', '2026-12-16'],
  [origin + '/research-documentation/storage-records-for-research-peptides', '2026-12-16'],
  [origin + '/buying-in-canada', '2026-12-16'],
  [origin + '/research-documentation', '2026-12-16'],
  [origin + '/research-documentation/report-traceability', '2026-12-17'],
  [origin + '/research-library/measurement', '2026-12-17'],
  [origin + '/research-documentation/batch-numbers-and-lot-labels', '2026-12-16'],
  [origin + '/research-documentation/dispatch-vs-delivery', '2026-12-16'],
  [origin + '/research-library/cosmetic-labels', '2026-12-16']
]);
const suppliesDescription = 'Compare 3 mL and 10 mL reconstitution solutions. Browse vial cases, caps, storage options and other laboratory supplies in the PURE catalog.';
const read = file => fs.readFileSync(file, 'utf8');
function update(file, transform) {
  const before = read(file);
  const after = transform(before);
  if (before !== after) fs.writeFileSync(file, after);
}

// The Next export replaces the earlier home document. Reuse the published
// business profile and the final page metadata without reserializing React.
function homepageSchema(html, site) {
  const marker = '</head>';
  const end = html.indexOf(marker);
  if (end < 0) throw Error('Missing storefront head');
  const head = JSDOM.fragment(html.slice(0, end));
  const organization = organizationSchema(site);
  const url = organization.url;
  const publisher = {'@id':organization['@id']};
  const website = {'@type':'WebSite', '@id':url+'#website', url, name:'PURE', alternateName:'PURE Labs', publisher};
  const page = {
    '@type':'WebPage', '@id':url+'#webpage', url,
    name:head.querySelector('title').textContent,
    description:head.querySelector('meta[name="description"]').content,
    image:head.querySelector('meta[property="og:image"]').content,
    isPartOf:{'@id':website['@id']}, about:publisher
  };
  const json = JSON.stringify({'@context':'https://schema.org','@graph':[organization,website,page]}).replaceAll('<','\\u003c');
  const script = '<script id="pure-home-schema" type="application/ld+json">' + json + '</script>';
  const current = head.querySelector('#pure-home-schema');
  if (current) return html.replace(current.outerHTML, () => script);
  return html.slice(0, end) + script + html.slice(end);
}

// Work from the final product exports. The earlier sitemap predates the
// storefront and still lists /shop, which serves the canonical homepage.
function publishCatalog(out, products) {
  const urls = new Set();
  // The old sitemap dates describe the superseded catalog. These exports and
  // their Canadian artwork have no reliable per-page modification timestamp.
  const replaced = new Set([origin + '/']);
  for (const {id} of products) {
    replaced.add(origin + '/product/' + id);
    replaced.add(origin + '/ca/product/' + id);
  }
  update(path.join(out, 'sitemap.xml'), xml => {
    const dom = new JSDOM(xml, { contentType: 'application/xml' });
    try {
      const doc = dom.window.document;
      const root = doc.documentElement;
      for (const loc of Array.from(doc.getElementsByTagName('loc'))) {
        const href = loc.textContent.trim();
        if (href === origin + '/shop') {
          const entry = loc.parentNode;
          const space = entry.previousSibling;
          if (space?.nodeType === 3 && !space.textContent.trim()) space.remove();
          entry.remove();
          continue;
        }
        if (urls.has(href)) throw Error('Duplicate sitemap URL ' + href);
        if (replaced.has(href)) loc.parentNode.querySelector('lastmod')?.remove();
        const modified = loc.parentNode.querySelector('lastmod');
        if (modified && guideEdits.has(href) && modified.textContent < guideEdits.get(href))
          modified.textContent = guideEdits.get(href);
        urls.add(href);
      }
      if (!urls.has(origin + '/')) throw Error('Canonical homepage missing from sitemap');
      for (const product of products) {
        const href = origin + '/product/' + product.id;
        if (urls.has(href)) continue;
        const file = path.join(out, 'product', product.id + '.html');
        const page = new JSDOM(read(file));
        try {
          const head = page.window.document.head;
          if (head.querySelector('link[rel="canonical"]')?.href !== href ||
              /noindex/i.test(head.querySelector('meta[name="robots"]')?.content || '')) {
            throw Error('Check product indexing before publication: ' + href);
          }
        } finally { page.window.close(); }
        const entry = doc.createElementNS(root.namespaceURI, 'url');
        const location = doc.createElementNS(root.namespaceURI, 'loc');
        location.textContent = href;
        entry.append(location);
        root.append('  ', entry, '\n');
        urls.add(href);
      }
      return '<?xml version="1.0" encoding="UTF-8"?>\n' + dom.serialize() + '\n';
    } finally { dom.window.close(); }
  });
  update(path.join(out, 'llms.txt'), body => body.replaceAll('(' + origin + '/shop)', '(' + origin + '/)')
    .replace(/(\(https:\/\/getpurelabs\.com\/shop\/supplies\): )[^\r\n]*/, '$1' + suppliesDescription));
  return urls;
}

// The shared navigation is English. Its back and bag labels are translated
// by plain-pages and the bag count continues to update in the page language.
function markNavigationLanguage(doc) {
  const language = doc.documentElement.lang;
  if (!language.startsWith('fr')) return;
  for (const region of doc.querySelectorAll('body > .plain-top, body > .plain-footer, body > .pure-dock')) {
    region.lang = 'en';
    for (const control of region.querySelectorAll('[data-plain-back], [data-plain-bag]')) {
      control.lang = language;
    }
  }
}

const introductions = {
  'cosmetic-labels': 'To check ingredients on products, start with the full list on the package. Find the ingredient by its standard cosmetic name (INCI). The order of the list alone cannot tell you the exact amount of each ingredient.',
  'cosmetic-studies': 'What did the study test? Check whether it used a single ingredient or the finished product. Then look at the comparison group, the length of the test and what the researchers measured.',
  formulation: 'Match the test report to the formula, batch and package. Check how long the test ran and how the sample was stored. A result for one package may not apply to another.',
  'material-identity': 'Two names can refer to the same material. One name can also cover several forms. Compare the sequence, the part of the chain under study and the form named in the original paper.',
  'metabolic-research': 'A study may use a short code in place of a compound name. Find that code in the original paper. Check what the authors studied and which changes they measured before comparing two results.',
  signalling: 'A number in a peptide name may mark a section of a longer chain. Check where that section starts and ends. Then look for any changes the authors made to the chain.'
};

// Keep the solution filter, count and quick-add controls scoped to the original
// cards. Link the rest of the live Supplies catalog outside those controls.
function linkSupplies(doc, catalog, products) {
  const main = doc.querySelector('main');
  const grid = main?.querySelector('#catalog-results');
  if (!grid) throw Error('Missing supplies catalog grid');
  main.querySelector('nav[data-supply-links]')?.remove();
  const titles = new Map(products.filter(p => p.group === 'Supplies')
    .map(p => ['/product/' + p.id, p.name]));
  const linked = new Set([...main.querySelectorAll('a[href]')].map(a => a.getAttribute('href')));
  const nav = doc.createElement('nav');
  nav.dataset.supplyLinks = '';
  nav.setAttribute('aria-label', 'Other laboratory supplies');
  // The homepage owns the actual pack destinations, including format-only
  // products. Don't generate a second slug or choose a size for the visitor.
  for (const anchor of catalog.querySelectorAll('#catalog a[href^="/product/"]')) {
    const href = anchor.getAttribute('href');
    if (linked.has(href)) continue;
    const label = titles.get(href) || (/^\/product\/format-supplies-[a-z0-9-]+$/.test(href) && anchor.textContent.trim());
    if (!label) continue;
    const link = doc.createElement('a');
    link.href = href;
    link.textContent = label;
    if (nav.childElementCount) nav.append(' · ');
    nav.append(link);
    linked.add(href);
  }
  if (nav.childElementCount) {
    doc.title = 'Laboratory Supplies, Vial Cases & Storage | PURE';
    for (const meta of doc.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]')) {
      meta.content = doc.title;
    }
    for (const meta of doc.querySelectorAll('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]')) {
      meta.content = suppliesDescription;
    }
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const data = JSON.parse(script.textContent);
      const page = (data['@graph'] || [data]).find(node => node['@type'] === 'CollectionPage' && node.url === origin + '/shop/supplies');
      if (!page) continue;
      page.name = doc.title.replace(/ \| PURE$/, '');
      page.description = suppliesDescription;
      script.textContent = JSON.stringify(data).replaceAll('<','\\u003c');
    }
    const heading = doc.createElement('h2');
    heading.textContent = 'Other laboratory supplies';
    nav.prepend(heading);
    (main.querySelector('#catalog-empty') || grid).after(nav);
  }
}

// Place paragraph breaks before specific sentences, keeping the original
// text nodes, punctuation, inline links and cookie controls in order.
function splitPrivacyParagraphs(doc) {
  const starts = [
    'Individual product pages are excluded from this public analytics stream',
    'Referring page paths, search terms',
    'Account, checkout, payment, invoice and order-tracking pages',
    'This stream uses analytics cookies',
    'The tag can load directly on our public homepage',
    'The event counter stores only the day',
    'For checkout reporting we also record',
    'For partner reporting, we count',
    'We retain payout amounts',
    'Do not send bank login credentials'
  ];
  for (const paragraph of doc.querySelectorAll('main .pure-policy-content p')) {
    if (paragraph.attributes.length) continue;
    let current = paragraph;
    for (const start of starts) {
      const boundary = '. ' + start;
      const node = [...current.childNodes].find(n => n.nodeType === 3 && n.data.includes(boundary));
      if (!node) continue;
      const next = doc.createElement('p');
      node.splitText(node.data.indexOf(boundary) + 2);
      while (node.nextSibling) next.append(node.nextSibling);
      current.after(next);
      current = next;
    }
  }
}

function publish(out, products) {
  update(path.join(out, 'index.html'), html => homepageSchema(html, require('../config/site.ts').site));
  const urls = publishCatalog(out, products);
  const file = route => path.join(out, '__pure_design', 'pages', route, 'index.html');
  const edit = (route, change) => update(file(route), html => {
    const dom = new JSDOM(html);
    try {
      change(dom.window.document);
      return dom.serialize();
    } finally { dom.window.close(); }
  });

  for (const url of urls) {
    if (url.startsWith(origin + '/fr/')) edit(url.slice(origin.length + 1), markNavigationLanguage);
    if (guideEdits.has(url)) edit(url.slice(origin.length + 1), doc => {
      for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
        const data = JSON.parse(script.textContent);
        for (const node of Array.isArray(data) ? data : data['@graph'] || [data]) {
          if (['Article','CollectionPage'].includes(node['@type']) && (!node.dateModified || node.dateModified < guideEdits.get(url)))
            node.dateModified = guideEdits.get(url);
        }
        script.textContent = JSON.stringify(data).replaceAll('<','\\u003c');
      }
    });
  }
  edit('privacy-policy', splitPrivacyParagraphs);
  edit('shop/supplies', doc => {
    const home = new JSDOM(read(path.join(out, 'index.html')));
    try { linkSupplies(doc, home.window.document, products); }
    finally { home.window.close(); }
  });
  const index = require('./report-data.cjs');
  edit('coas', doc => {
    index.linkArchive(doc, out);
    const count = doc.querySelector('main #report-count');
    if (count && !doc.getElementById('supplier-archive-title')) {
      count.insertAdjacentHTML('beforebegin', '<h2 id="supplier-archive-title">Supplier report archive</h2>');
    }
  });
  edit('research-glossary', doc => {
    doc.title = 'Peptide and Laboratory Glossary | PURE Labs';
    for (const meta of doc.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]')) {
      meta.content = doc.title;
    }
  });
  for (const [slug, lead] of Object.entries(introductions)) {
    edit('research-library/' + slug, doc => {
      const paragraph = doc.querySelector('main > .guide-lead');
      if (paragraph && !paragraph.children.length) paragraph.textContent = lead;
      if (slug === 'cosmetic-labels' && paragraph && !paragraph.querySelector('a[href="#checking-canada-cosmetic-ingredient-hotlist"]')) {
        const chapter = doc.getElementById('checking-canada-cosmetic-ingredient-hotlist');
        if (!chapter) throw Error('Missing Canadian ingredient chapter');
        const link = doc.createElement('a');
        link.href = '#' + chapter.id;
        link.textContent = 'How to check Health Canada’s Cosmetic Ingredient Hotlist';
        paragraph.append(' ', link, '.');
      }
    });
  }
  // Keep the calculation or evidence one click from the relevant comparison.
  function guideLink(doc, section, href, label) {
    const paragraph = doc.getElementById(section)?.querySelector('p');
    if (!paragraph) throw Error('Missing guide paragraph in ' + section);
    if (!fs.existsSync(file(href.slice(1).split('#')[0]))) throw Error('Missing resource ' + href);
    if (paragraph.querySelector('a[href="' + href + '"]')) return;
    const link = doc.createElement('a');
    link.href = href;
    link.textContent = label;
    paragraph.append(' ', link, '.');
  }
  edit('research-library/measurement', doc => {
    guideLink(doc, 'mass-units-on-labels--guide-step-0', '/research-tools/unit-conversion',
      'Check the conversion between milligrams and micrograms');
    guideLink(doc, 'mass-units-on-labels--guide-step-1', '/research-tools/mass-concentration',
      'Calculate mass per unit volume');
    guideLink(doc, 'mass-units-on-labels--guide-step-1', '/research-tools/molar-concentration',
      'Convert mg/mL to µM using the molar mass of the same material');
    guideLink(doc, 'what-confirms-a-peptide-sequence--guide-step-2', '/research-tools/peptide-molecular-weight#validation',
      'Compare two sequences with the same calculated mass');
    guideLink(doc, 'compare-chromatograms--guide-step-2', index.page + '#repeated-lot-codes',
      'See why a matching lot code alone cannot identify a sample');
  });
  edit('research-library/study-design', doc => {
    guideLink(doc, 'reading-concentration-response-curves--guide-step-0', '/research-tools/molar-concentration',
      'Convert µg/mL or ng/mL to µM using molar mass');
  });
  edit('local', require('./waterloo-guides.cjs').enhance);
  edit('research-documentation/bpc-157-vs-tb-500', require('./compare-records.cjs').enhance);
  edit('research-documentation/coa-vs-sds', require('./record-questions.cjs').sds);
  edit('research-documentation/storage-records-for-research-peptides', require('./record-questions.cjs').storage);
  edit('buying-in-canada', require('./canada-search.cjs').enhance);
  edit('research-library/cosmetic-labels', require('./copper-labels.cjs').enhance);
  edit(index.page.slice(1), doc => index.publish(doc, out));
  related.build(out);
}

module.exports = { publish, publishCatalog, markNavigationLanguage, linkSupplies, splitPrivacyParagraphs, homepageSchema };
