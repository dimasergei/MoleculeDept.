'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const related = require('./strengthen-related-links.cjs');

const origin = 'https://getpurelabs.com';
const read = file => fs.readFileSync(file, 'utf8');
function update(file, transform) {
  const before = read(file);
  const after = transform(before);
  if (before !== after) fs.writeFileSync(file, after);
}

// Work from the final product exports. The earlier sitemap predates the
// storefront and still lists /shop, which serves the canonical homepage.
function publishCatalog(out, products) {
  update(path.join(out, 'sitemap.xml'), xml => {
    const dom = new JSDOM(xml, { contentType: 'application/xml' });
    try {
      const doc = dom.window.document;
      const root = doc.documentElement;
      const urls = new Set();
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
  update(path.join(out, 'llms.txt'), body => body.replaceAll('(' + origin + '/shop)', '(' + origin + '/)'));
}

const introductions = {
  'cosmetic-labels': 'Start with the ingredient list on the package. Match the printed name to the ingredient you want to check. A name alone cannot tell you how much the formula contains or how well it works.',
  'cosmetic-studies': 'What did the study test? Check whether it used a single ingredient or the finished product. Then look at the comparison group, the length of the test and what the researchers measured.',
  formulation: 'Match the test report to the formula, batch and package. Check how long the test ran and how the sample was stored. A result for one package may not apply to another.',
  'material-identity': 'Two names can refer to the same material. One name can also cover several forms. Compare the sequence, the part of the chain under study and the form named in the original paper.',
  'metabolic-research': 'A study may use a short code in place of a compound name. Find that code in the original paper. Check what the authors studied and which changes they measured before comparing two results.',
  signalling: 'A number in a peptide name may mark a section of a longer chain. Check where that section starts and ends. Then look for any changes the authors made to the chain.'
};

function publish(out, products) {
  publishCatalog(out, products);
  const file = route => path.join(out, '__pure_design', 'pages', route, 'index.html');
  const edit = (route, change) => update(file(route), html => {
    const dom = new JSDOM(html);
    try {
      change(dom.window.document);
      return dom.serialize();
    } finally { dom.window.close(); }
  });

  edit('coas', doc => {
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
  // Cite the publisher's guide page (with the current PDF download), not a
  // direct PDF endpoint that returned HTTP 429 during the site audit.
  update(file('research-library/measurement'), html => html.replaceAll(
    'https://www.eurachem.org/images/stories/Guides/pdf/MV_guide_3rd_ed_V1_EN.pdf',
    'https://www.eurachem.org/index.php/publications/guides/mv'
  ));
  for (const [slug, lead] of Object.entries(introductions)) {
    edit('research-library/' + slug, doc => {
      const paragraph = doc.querySelector('main > .guide-lead');
      if (paragraph && !paragraph.children.length) paragraph.textContent = lead;
    });
  }
  related.build(out);
}

module.exports = { publish };
