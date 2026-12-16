'use strict';

// Add links to the final static documents, after the legacy header is removed.
// Keep each recommendation in the relevant subject area, outside filters and forms.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const related = {
  '/local': [
    ['/buying-in-canada', 'Canadian shipping costs and documentation'],
    ['/research-documentation/report-traceability', 'Why the same lot code can match multiple reports']
  ],
  '/coas': [
    ['/research-documentation/report-traceability', 'Lot codes in 87 supplier reports'],
    ['/research-documentation/supplier-checklist', 'Compare supplier documentation']
  ],
  '/testing-process': [
    ['/research-documentation/report-traceability', 'Check for repeated lot codes'],
    ['/research-documentation/batch-numbers-and-lot-labels', 'Record a missing lot number']
  ],
  '/research-documentation/reading-a-coa': [
    ['/research-documentation/report-traceability', 'Compare lot codes across the report archive']
  ],
  '/shop/cellular-research': [
    ['/collections/cellular-ageing-research', 'Compare cellular ageing research materials'],
    ['/ca/product/b-12', 'B-12 sizes and Canadian pricing']
  ],
  '/shop/research-peptides': [
    ['/collections/featured-compounds', 'Featured compounds and supplier reports'],
    ['/buying-in-canada', 'Research peptide documentation in Canada'],
    ['/research-documentation/reading-a-coa', 'Read a supplier certificate of analysis']
  ],
  '/shop/metabolic-research': [
    ['/collections/metabolic-reference', 'Compare metabolic research records']
  ],
  '/shop/tissue-research': [
    ['/collections/tb500-identity', 'Check the identity of a TB-500 sample']
  ],
  '/collections/cellular-ageing-research': [
    ['/ca/product/b-12', 'B-12 sizes and Canadian pricing']
  ],
  '/shop/supplies': [
    ['/ca/product/bac-10', '10 mL reconstitution solution in Canada'],
    ['/collections/solution-formats', 'Compare reconstitution solution volumes']
  ],
  '/shop/blends': [
    ['/collections/multi-item-research-sets', 'Premixed blends and separate vials']
  ],
  '/research-documentation/single-materials-and-blends': [
    ['/collections/peptide-blends', 'Compare the components of premixed blends']
  ],
  '/shop/neuroscience-research': [
    ['/research-documentation/selank-and-semax-research-records', 'Compare Selank and Semax records']
  ],
  '/research-documentation/batch-numbers-and-lot-labels': [
    ['/research-documentation/storage-records-for-research-peptides', 'Match storage records to a lot number']
  ],
  '/buying-in-canada': [
    ['/delivery/manitoba/winnipeg', 'Shipping to Winnipeg'],
    ['/delivery/nova-scotia/halifax', 'Shipping to Halifax']
  ],
  '/shipping-policy': [
    ['/research-documentation/dispatch-vs-delivery', 'How dispatch and delivery dates differ'],
    ['/support', 'Get help with a shipment']
  ],
  '/payment-options': [
    ['/collections/digital-gifts', 'Digital gift card options'],
    ['/membership-terms', 'Membership terms and billing']
  ]
};

const calculator = '/research-tools/peptide-molecular-weight';
function improveCitation(main) {
  // Name the self-link with the cited title. Keep the printable URL in the citation.
  for (const link of main.querySelectorAll('a[href="' + calculator + '"]')) {
    const label = link.textContent.trim();
    if (!label) {
      link.textContent = 'Peptide molecular weight calculator';
    } else if (label === 'https://getpurelabs.com' + calculator) {
      const cite = link.closest('p')?.querySelector('cite');
      if (!cite || cite.querySelector('a')) continue;
      link.replaceWith(label);
      link.textContent = cite.textContent;
      cite.replaceChildren(link);
    }
  }
}

function build(out = path.resolve(__dirname, '../public-build')) {
  const pages = path.join(out, '__pure_design', 'pages');
  const fileFor = route => path.join(pages, route, 'index.html');
  const linked = new Set();
  for (const source of [...Object.keys(related), calculator]) {
    const file = fileFor(source);
    const html = fs.readFileSync(file, 'utf8');
    const dom = new JSDOM(html);
    try {
      const document = dom.window.document;
      const main = document.querySelector('main');
      if (!main) throw new Error('Missing content in ' + source);
      if (source === calculator) improveCitation(main);
      else {
        const nav = document.createElement('nav');
        nav.setAttribute('aria-label', 'Related information');
        for (const [target, label] of related[source]) {
          if (!fs.existsSync(fileFor(target))) throw new Error('Missing related page ' + target);
          linked.add(target);
          if (main.querySelector('a[href="' + target + '"]')) continue;
          const link = document.createElement('a');
          link.href = target;
          link.textContent = label;
          if (nav.childElementCount) nav.append(' · ');
          nav.append(link);
        }
        if (nav.childElementCount) main.append(nav);
      }
      const result = dom.serialize();
      if (result !== html) fs.writeFileSync(file, result);
    } finally {
      dom.window.close();
    }
  }
  console.log('Verified contextual links to ' + linked.size + ' related pages and the calculator citation.');
}

module.exports = { build };
if (require.main === module) build();
