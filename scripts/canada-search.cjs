'use strict';

// Enrich the existing en-CA guide after the design export. Preserve its
// language alternatives, policy copy, stable URL and single Article record.
const {site} = require('../config/site.ts');
const {reports} = require('../data/supplier-coas.json');
const url = site.origin + '/buying-in-canada';

function enhance(doc) {
  if (doc.querySelector('link[rel="canonical"]')?.href !== url) {
    throw Error('Expected the Canadian buying guide');
  }
  const main = doc.querySelector('main .ed-national');
  const example = reports.find(r => r.report_id === '0292.OPT.260727-R1');
  const table = main.querySelector('.ed-buy-table');
  const report = main.querySelector('a[href="/research-documentation/reading-a-coa"]').closest('section');
  const costs = main.querySelector('a[href="/volume-pricing"]').closest('section');
  const shipping = main.querySelector('.ed-layout a[href="/shipping-policy"]').closest('section');

  main.querySelector('.ed-hero p').textContent = 'For a Canadian research peptide order, compare the vial label, the laboratory report and the lot assigned to the shipment. Check the delivered cost in Canadian dollars (CAD).';
  const browse = main.querySelector('.ed-hero a[href="/shop"]');
  if (browse) browse.href = '/shop/research-peptides';

  // Each example in the existing national comparison has a Canadian URL.
  // Keep the supplier library links scoped to the same material.
  for (const product of table.querySelectorAll('a[href^="/product/"]')) {
    product.href = '/ca' + product.getAttribute('href');
  }
  const comparison = table.closest('section');
  comparison.querySelector('h2').textContent = 'Which vial sizes do the Canadian listings show?';
  comparison.querySelector('p').textContent = 'These three examples link to Canadian listings. Each report link opens the supplier archive for that material. Check the size and lot on the individual report.';
  report.querySelector('h2').textContent = 'Does a supplier certificate cover my shipment?';
  const [scope, record] = report.querySelectorAll('p');
  scope.innerHTML = 'The certificate of analysis (COA) covers the sample the laboratory tested. A matching name and vial size alone cannot establish a lot match. Ask PURE for the lot assigned to the order, then <a href="/research-documentation/report-traceability">check the link between that lot and the tested sample</a>.';
  record.replaceChildren('For example, ');
  const verification = doc.createElement('a');
  verification.href = example.verification_url;
  verification.textContent = 'Optiq Health Labs report ' + example.report_id;
  record.append(verification, ' identifies lot ' + example.lot + ' for a 10 mg BPC-157 sample. If the shipment shows a different lot, request the corresponding record before relying on the result.');
  report.querySelector('a[href^="/coas?q="]').href = '/coas?q=' + encodeURIComponent(example.report_id);

  costs.querySelector('h2').textContent = 'How do I compare delivered costs in CAD?';
  costs.querySelector('p').innerHTML = 'For two quotes with the same material and vial size, compare the totals after discounts, shipping and applicable taxes in the same currency. Divide each total by the number of vials. Keep the report and lot details with each quote using the <a href="/research-documentation/supplier-checklist">supplier checklist</a>.';
  shipping.querySelector('h2').textContent = 'When does carrier transit begin?';
  const timing = shipping.querySelector('p');
  timing.textContent = 'Carrier transit begins at dispatch. ' + site.shipping.processingEstimate + ' ' + site.shipping.transitEstimate + ' ';
  const dispatch = doc.createElement('a');
  dispatch.href = '/research-documentation/dispatch-vs-delivery';
  dispatch.textContent = 'See how a dispatch cutoff affects delivery estimates.';
  timing.append(dispatch);

  const description = 'Check the supplier report against the shipment lot, compare research peptide costs in CAD and distinguish order processing from transit in Canada.';
  for (const field of doc.querySelectorAll('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]')) {
    field.content = description;
  }
  const schema = doc.querySelector('#pure-search-schema');
  const data = JSON.parse(schema.textContent);
  const article = data['@graph'].find(node => node['@type'] === 'Article' && node.url === url);
  article.description = description;
  article.articleSection = [...main.querySelectorAll('.ed-box > h2')].map(h => h.textContent.trim());
  article.citation = verification.href;
  schema.textContent = JSON.stringify(data).replaceAll('<', '\\u003c');
}

module.exports = {enhance};
