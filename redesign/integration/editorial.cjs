'use strict';

// Editorial changes are applied to the saved static documents at build time.
// The package remains an immutable input; current commerce and native policy
// content are merged by their respective integration modules.
const path = require('node:path');
const { editions } = require('./scientific-editions.cjs');

const canonicalOverrides = Object.freeze({
  '/collections/metabolic-signalling': '/shop/metabolic-research',
  '/collections/laboratory-support': '/shop/supplies',
  '/collections/tissue-reference': '/shop/tissue-research'
});

const canonicalRationales = Object.freeze({
  '/collections/metabolic-signalling': 'The same six products and shopping intent as /shop/metabolic-research; the saved page adds navigation copy rather than a separate reference article.',
  '/collections/laboratory-support': 'The same two laboratory solution listings as /shop/supplies; the additional document links do not create a different product collection.',
  '/collections/tissue-reference': 'The same seven tissue-research product listings as /shop/tissue-research; the short related-enquiry link does not change the primary collection intent.'
});

const resources = Object.freeze({
  coaWorksheet: '/downloads/research/coa-review-worksheet.html',
  supplierWorksheet: '/downloads/research/supplier-comparison-worksheet.html',
  coa: '/research-documentation/reading-a-coa',
  traceability: '/research-documentation/report-traceability',
  purity: '/research-documentation/purity-identity-and-assay',
  uncertainty: '/research-documentation/measurement-uncertainty-and-detection-limits',
  research: '/research-documentation/reading-research-studies',
  units: '/research-tools/unit-conversion',
  mass: '/research-tools/mass-concentration',
  molar: '/research-tools/molar-concentration',
  glossary: '/research-glossary'
});

const checkedSources = Object.freeze([
  { url: 'https://goldbook.iupac.org/terms/view/M03713', title: 'IUPAC Gold Book: mass concentration', purpose: 'Mass of a constituent per volume of mixture; stock-record comparison.' },
  { url: 'https://goldbook.iupac.org/terms/view/A00295', title: 'IUPAC Gold Book: amount concentration', purpose: 'Amount of substance per volume; distinction from mass concentration.' },
  { url: 'https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-7-reporting-uncertainty', title: 'NIST TN 1297, section 7: reporting uncertainty', purpose: 'Retaining the stated uncertainty type, units and coverage information.' },
  { url: 'https://www.canadapost-postescanada.ca/cpc/en/support/articles/addressing-guidelines/postal-codes.page', title: 'Canada Post: postal codes', purpose: 'Six-character pattern and province/region initial used by the local format checker.' }
]);

const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const link = (href, label) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
const source = (href, label) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
const resourceLinks = list => `<nav class="ed-links" aria-label="Related practical resources">${list.map(([href, label]) => link(href, label)).join(' · ')}</nav>`;

const guideEnhancements = Object.freeze({
  'dispatch-vs-delivery': {
    heading: 'How to count delivery days for a Canada Post parcel',
    body: () => `<p>Canada Post’s domestic delivery standards estimate when the carrier will first try to deliver your parcel. Check the service name and both postal codes. Start counting on the first business day after Canada Post treats the parcel as mailed. Skip weekends and statutory holidays.</p>
<h3>What if the parcel misses Friday’s cutoff?</h3>
<p>Suppose the service estimate is two business days and there are no holidays. If the sender drops off the parcel before Friday’s local cutoff, Monday is day one and Tuesday is day two.</p>
<p>After Friday’s cutoff, Canada Post counts Monday as the mailing day. Tuesday is day one and Wednesday is day two. The service is the same in both cases. The mailing day changes the estimate.</p>
<p>If tracking shows only that the sender created a label, ask when the carrier received the parcel. For a PURE order, include your order number and tracking link when you <a href="/customer-care">contact customer care</a>.</p>`
  },
  'storage-records-for-research-peptides': {
    reviewed: '2026-12-10',
    reference: {title: 'FDA and ICH Q1A(R2), scope of stability evidence', url: 'https://www.fda.gov/regulatory-information/search-fda-guidance-documents/q1ar2-stability-testing-new-drug-substances-and-products'},
    heading: 'Worked case: a gap in a shipment temperature record',
    body: () => '<p>Suppose the supplier document gives a condition for an unopened container, but the carrier record has a four-hour gap. Enter the recorded interval, the missing interval, the container condition and the document revision separately. The adjacent readings cannot tell you the temperature during that gap. Ask the issuer which stability record covers the specific material and condition before recording a suitability decision. Use the linked stability references to identify the evidence a material-specific decision needs.</p>' + resourceLinks([[resources.traceability, 'Trace the material and document identifiers'], [resources.coaWorksheet, 'Record unresolved evidence']])
  },
  'reading-peptide-hplc-area-percent': {
    reviewed: '2026-12-10',
    reference: {title: 'Agilent OpenLab CDS, area-percent calculation', url: 'https://www.agilent.com/cs/library/usermanuals/public/CDS_v2.8_DataAnalysisReferenceGuide_en.pdf'},
    heading: 'Worked case: two peak areas and an omitted signal',
    body: () => `<figure><svg viewBox="0 0 400 140" width="400" height="140" style="max-width:100%;height:auto" role="img" aria-labelledby="trace-diagram-title trace-diagram-description">
      <title id="trace-diagram-title">Illustrative chromatogram showing a main peak, a shoulder and a smaller peak</title>
      <desc id="trace-diagram-description">Detector response is shown against time. The main peak has a shoulder on its descending side. A small resolved peak appears later. This schematic has no numerical area scale.</desc>
      <g fill="none" stroke="currentColor" stroke-width="2"><path d="M16 12 V110 H390"/><path d="M16 107 H61 C72 107 80 96 87 58 S106 18 112 34 S120 67 129 69 S140 93 150 101 S167 107 189 107 H235 C250 107 254 85 263 85 S277 107 293 107 H386"/>
      <path stroke-dasharray="3 3" d="M103 25 L124 14 M131 69 L159 50 M263 85 L274 64"/></g>
      <g fill="currentColor" font-family="sans-serif" font-size="16"><text x="127" y="17">Main peak</text><text x="162" y="53">Shoulder</text><text x="277" y="65">Smaller peak</text><text x="166" y="133">Time →</text></g></svg>
      <figcaption>Illustrative detector response over time. PURE drew this schematic to show how an unresolved shoulder differs from a separately integrated peak. It depicts no laboratory sample or measured peak areas.</figcaption></figure>` + '<p>In an illustrative trace, the main peak contributes 950 response units and the only other integrated peak contributes 50. The main peak accounts for 95% of the included response. An unintegrated shoulder is visible, but the report gives no area for it. Its contribution cannot be recovered from the two recorded values. Mark the denominator and integration uncertainty on a copy of the report; the arithmetic alone cannot determine a mass fraction.</p>' + resourceLinks([[resources.purity, 'Compare detector area with a measured assay'], [resources.coaWorksheet, 'Record the integration basis']])
  },
  'reading-a-peptide-mass-spectrum': {
    reviewed: '2026-12-10',
    reference: {title: 'IUPAC Gold Book, mass-to-charge ratio', url: 'https://goldbook.iupac.org/terms/view/M03752'},
    heading: 'Worked case: a neutral calculation and an ion signal',
    body: () => '<p>Gly–Ala and Ala–Gly both have a calculated average neutral molar mass of 146.1445 g/mol. The reversed sequence preserves elemental composition. A mass-spectrum axis instead reports mass-to-charge ratio for detected ions. Before comparing a reported peak with a calculation, check its charge assignment, adduct and isotope convention. A number compatible with one composition cannot resolve residue order on its own.</p>' + resourceLinks([['/research-tools/peptide-molecular-weight', 'Check the neutral Gly–Ala example and its mass constants'], [resources.purity, 'Separate a mass observation from identity']])
  },
  'reading-peptide-solubility-statements': {
    reviewed: '2026-12-10',
    reference: {title: 'IUPAC Gold Book, solubility', url: 'https://goldbook.iupac.org/terms/view/S05740'},
    heading: 'Worked case: two statements use different bases',
    body: () => '<p>One hypothetical record says “soluble” without reporting a solvent or temperature. A second gives a measured solubility in g/L for a named form under specified conditions. The first statement supplies no numerical value for ranking these records. Copy the form, solvent, temperature, unit and measurement basis before deciding whether the second record can answer the first question. A calculated sequence mass cannot fill in those missing observations.</p>' + resourceLinks([[resources.glossary, 'Scientific terms used in measurement records'], [resources.research, 'Check what a study measured']])
  },
  'currency-and-order-totals': {
    heading: 'Keep a dated comparison record',
    body: () => `<p>The shared catalog starts in USD. Canadian pricing is available in CAD. An explicit currency selection takes precedence over a location hint. A dollar sign alone leaves the currency ambiguous. Record the currency code, exact labelled size, quantity, merchandise subtotal after discounts, shipping and any optional charges. The destination determines which carrier services can be quoted. Check the selected payment method’s currency and final payable amount before payment.</p><p>PURE ships from Waterloo, Ontario. When comparing an order delivered in Canada with one delivered to the United States, keep each destination, quote date and currency beside its total. A conversion cannot make different package sizes or shipping services equivalent. The <a href="/shipping-policy">shipping policy</a> explains current terms for carrier delivery.</p>${resourceLinks([[resources.supplierWorksheet, 'Supplier comparison worksheet'], ['/commercial-terms', 'Current checkout terms']])}`
  },
  'compare-price-per-milligram': {
    heading: 'Keep the numerator and denominator visible',
    body: () => `<p>Record both the price used and the labelled mass beside the calculated unit price. Keep delivery charges in a separate field until you choose a consistent way to allocate them across the order. A lower price per labelled milligram does not establish identity, measured content or the relationship between the tested sample and the delivered vial.</p>${resourceLinks([[resources.supplierWorksheet, 'Record a supplier comparison'], [resources.purity, 'Understand purity, identity and assay']])}`
  },
  'research-peptide-purchasing-risk-review': {
    heading: 'Make the unresolved questions actionable',
    body: () => `<p>For each requirement, record the observation, the original document or listing, the date checked and the question still open. For example, an available supplier report can support a submitted-sample observation while the lot assigned to the order remains unconfirmed. Give that question an owner and record the response before treating it as resolved.</p>${resourceLinks([[resources.supplierWorksheet, 'Supplier comparison worksheet'], [resources.coaWorksheet, 'COA review worksheet']])}`
  },
  'evaluating-independent-laboratory-reports': {
    heading: 'Separate document verification from lot matching',
    body: () => `<p>Use separate fields for the original report, the laboratory sample identifier, the lot printed on the report, and the lot observed on the received vial. Retrieving an authentic report verifies the document you retrieved; it does not by itself establish that your vial came from the tested lot. Preserve a missing lot link as an open item.</p>${resourceLinks([[resources.coaWorksheet, 'Record the evidence and unknowns'], [resources.traceability, 'Follow the report and lot record']])}`
  },
  'comparing-peptide-lots': {
    heading: 'Retain the uncertainty statement with each result',
    body: () => `<p>Copy the reported value, unit and uncertainty statement together. If expanded uncertainty is given, retain the coverage factor and the stated basis for any confidence interpretation. Do not assume that every plus-or-minus value has the same meaning or that a report without an uncertainty statement has zero uncertainty.</p><p>Reference: ${source(checkedSources[2].url, 'NIST guidance on reporting uncertainty')}.</p>${resourceLinks([[resources.uncertainty, 'Measurement uncertainty and detection limits'], [resources.coaWorksheet, 'Compare individual report results']])}`
  },
  'interpreting-a-peptide-stock-record': {
    heading: 'Check which concentration was recorded',
    body: () => `<p>A hypothetical laboratory record listing 12 mg in a final volume of 6 mL represents a mass concentration of 2 mg/mL, equivalent to 2 g/L. If the documented chemical form has a molar mass of 600 g/mol, that same value corresponds to 2 ÷ 600 mol/L, approximately 3.33 mmol/L. The molar mass must belong to the exact material form; the arithmetic cannot supply a missing identity or concentration measurement.</p><p>Definitions: ${source(checkedSources[0].url, 'IUPAC mass concentration')} and ${source(checkedSources[1].url, 'IUPAC amount concentration')}.</p>${resourceLinks([[resources.mass, 'Mass concentration calculator'], [resources.molar, 'Molar concentration calculator'], [resources.units, 'Mass and volume unit conversion']])}`
  },
  'how-manufacturing-origin-appears-in-peptide-records': {
    heading: 'Keep fulfillment origin separate from manufacture',
    body: () => `<p>PURE ships orders from Waterloo, Ontario. A dispatch location identifies where an order is fulfilled; it does not establish where a material was synthesized, filled, tested or released. Record each named organization and activity separately and request the corresponding source document when manufacturing origin is a purchasing requirement.</p>${resourceLinks([['/about', 'PURE business and fulfillment information'], [resources.supplierWorksheet, 'Record supplier observations']])}`
  }
});

// These additions are deliberately route-specific. Existing scientific prose
// and its primary references are not mass-rewritten or expanded for word count.
const relatedResources = Object.freeze({
  'laboratory-reorder-point-register': [[resources.traceability, 'Keep lot and receipt records traceable'], [resources.coaWorksheet, 'Attach a COA review to the receipt record']],
  'reading-a-reconstitution-specification': [[resources.glossary, 'Definitions for interpreting laboratory records'], [resources.mass, 'Check mass concentration arithmetic']],
  'reading-animal-study-evidence': [[resources.research, 'Read a study within its evidence limits']],
  'reading-peptide-solubility-statements': [[resources.molar, 'Check mass-to-molar concentration units'], [resources.glossary, 'Scientific terms and definitions']],
  'bacteriostatic-water-and-research-diluents': [[resources.coa, 'Read the scope of a laboratory report'], [resources.coaWorksheet, 'Record the item-specific evidence']]
});

function appendSection(document, main, id, title, body, className = 'ed-box') {
  if (main.querySelector(`[data-editorial-section="${id}"]`)) return false;
  const section = document.createElement('section');
  section.className = className;
  section.dataset.editorialSection = id;
  section.innerHTML = `<h2>${escapeHtml(title)}</h2>${body}`;
  const article = main.querySelector('.ed-article');
  if (article) article.append(section);
  else (main.querySelector('.ed-page,.svc,.merch-page') || main).append(section);
  return true;
}

function recordScientificReview(document, section, edition) {
  const credit = document.createElement('p');
  credit.className = 'ed-topic';
  credit.dataset.editorialReview = '';
  credit.innerHTML = `Materially reviewed <time datetime="${edition.reviewed}">${edition.reviewed}</time> by PURE editorial. <a href="/corrections-policy">Corrections and source updates</a>.`;
  section.append(credit);
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const data = JSON.parse(script.textContent);
    const nodes = Array.isArray(data) ? data : data['@graph'] || [data];
    for (const node of nodes.filter(item => [item['@type']].flat().includes('Article'))) {
      node.dateModified = edition.reviewed;
      if (edition.description) node.description = edition.description;
      node.citation = [...new Set([...(node.citation || []), ...edition.citations])];
      node.author = { '@type': 'Organization', name: 'PURE', url: 'https://getpurelabs.com/about' };
    }
    script.textContent = JSON.stringify(data);
  }
}

function applyScientificEdition(document, main, edition) {
  if (!appendSection(document, main, 'scientific-case-study', edition.heading, edition.body)) return false;
  document.title = edition.title;
  document.head.querySelector('meta[name="description"]').content = edition.description;
  recordScientificReview(document, main.querySelector('[data-editorial-section="scientific-case-study"]'), edition);
  return true;
}

const collectionCopy = {
  '/shop/research-peptides': {
    title: 'Research Peptides by Compound and Vial Size | PURE',
    description: 'Compare research peptides by named compound and labelled vial size. Follow available supplier reports and check the sample identifiers before matching a lot.',
    intro: 'Compare each compound by its name and labelled vial size. In the supplier report, check which sample was tested and which property was measured.',
    detail: 'Search the <a href="/coas">supplier report library</a> by compound or report number. For a label-to-report comparison, use the <a href="/research-documentation/reading-a-coa">peptide certificate of analysis guide</a>. A posted supplier report applies to the sample identified by its issuer.'
  },
  '/shop/supplies': {
    title: 'Laboratory Supplies and Reconstitution Solution Sizes | PURE',
    description: 'Compare 3 mL and 10 mL laboratory reconstitution solutions by labelled volume. Check each listing for its current availability, item details and shipping options.',
    intro: 'Compare reconstitution solutions by labelled volume. Open the 3 mL or 10 mL listing to check the item details and current availability.',
    detail: 'The <a href="/product/bac-3">3 mL solution</a> and <a href="/product/bac-10">10 mL solution</a> have separate catalog entries. For an assigned reference value or measurement uncertainty, see <a href="/research-documentation/reference-material-certificate-values">how to read a reference-material certificate</a>.'
  }
};

function applyCollectionCopy(document, main, copy) {
  const intro = main.querySelector('.shop-intro');
  if (!intro || intro.hasAttribute('data-editorial-collection')) return false;
  intro.dataset.editorialCollection = '';
  document.title = copy.title;
  document.head.querySelector('meta[name="description"]').content = copy.description;
  intro.querySelector('h1 + p').textContent = copy.intro;
  intro.querySelector('details p').innerHTML = copy.detail + ' The current display currency is <span data-pure-currency-label>USD</span>. Check the payable currency with your checkout quote. See <a href="/research-documentation/currency-and-order-totals">Canadian and US currency and shipping comparisons</a>.';
  return true;
}

function replaceText(document, main, replacements) {
  let changes = 0;
  const walker = document.createTreeWalker(main, 4);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement?.closest('script,style,[data-pure-currency-label]')) continue;
    let updated = node.nodeValue;
    for (const [before, after] of replacements) updated = updated.replaceAll(before, after);
    if (updated !== node.nodeValue) { node.nodeValue = updated; changes++; }
  }
  for (const element of main.querySelectorAll('[aria-label],[title]')) {
    for (const name of ['aria-label', 'title']) {
      if (!element.hasAttribute(name)) continue;
      const before = element.getAttribute(name);
      const after = before.replaceAll('to demo cart', 'to cart');
      if (before !== after) { element.setAttribute(name, after); changes++; }
    }
  }
  return changes;
}

function currentFacts(root) {
  const { site } = require(path.join(root, 'config/site.ts'));
  const local = require(path.join(root, 'config/local-presence.json'));
  const quantity = require(path.join(root, 'quantity-pricing.js'));
  return { site, local, quantity };
}

function findEntry(manifest, route) {
  if (Array.isArray(manifest)) return manifest.find(item => item.clean === route || item.route === route);
  if (manifest instanceof Map) return manifest.get(route);
  if (manifest?.clean === route || manifest?.route === route) return manifest;
  return manifest?.[route] || null;
}

function transformEditorial({ document, route, root, manifest }) {
  const main = document.querySelector('main');
  if (!main) return { route, changes: [], canonical: canonicalOverrides[route] || null };
  const changes = [];
  const { site, quantity } = currentFacts(root);
  const entry = findEntry(manifest, route);
  const replacements = [
    ['Catalogue prices in this preview are in US dollars. Each vial size displays its own price.', 'Each vial size shows its price in the selected display currency. Confirm the payable amount and currency in the order summary.'],
    ['This preview catalog displays US dollars. On a real order, check the final total, payment currency, delivery charge and taxes at checkout.', 'Select USD or CAD to view catalog prices. The order summary and payment page use the same currency and exact total. Check shipping and applicable tax before payment.'],
    ['Prices displayed in this private catalog use USD. The live checkout identifies the actual payment currency.', 'Check the selected display currency, then confirm the amount and currency payable for your order at checkout.'],
    ['Ce catalogue de démonstration affiche les prix en dollars américains. Pour une commande réelle, vérifiez le montant, la devise de paiement, les frais de livraison et les taxes à la caisse.', 'Les prix au Canada sont affichés par défaut en dollars canadiens. Le récapitulatif de la commande et la page de paiement utilisent la même devise et le même montant. Vérifiez aussi les frais de livraison et les taxes à la caisse.'],
    ['There is no size-matched supplier record in this preview.', 'No supplier report is published here for this labelled size.'],
    ['to demo cart', 'to cart']
  ];
  if (replaceText(document, main, replacements)) changes.push('current-public-currency-and-preview-copy');

  if (route.startsWith('/delivery/') || route.startsWith('/fr/livraison/')) {
    if (!main.querySelector('[data-editorial-origin]')) {
      const french = route.startsWith('/fr/');
      const note = document.createElement('p');
      note.className = 'svc-source';
      note.dataset.editorialOrigin = '';
      note.textContent = french
        ? 'PURE expédie les commandes depuis Waterloo, en Ontario. Les services de transport et les tarifs dépendent de votre adresse de livraison.'
        : 'PURE ships orders from Waterloo, Ontario. Enter your shipping address at checkout to see available carriers and rates.';
      const hero = main.querySelector('.ed-hero');
      if (hero) hero.after(note); else main.prepend(note);
      changes.push('waterloo-fulfillment-origin');
    }
  }

  // Make the free-shipping statement on the national buying guides derive from
  // the same current checkout facts, with the eligibility basis visible.
  if (route === '/buying-in-canada' || route === '/fr/guide-achat-canada') {
    const fr = route.startsWith('/fr/');
    const heading = fr ? 'Vérifier les frais avant le paiement' : 'Check the shipping charge before payment';
    const threshold = Number(site.shipping.freeThresholdCents / 100).toLocaleString(fr ? 'fr-CA' : 'en-CA');
    const body = fr
      ? `<p>La livraison standard et économique admissible au Canada est gratuite à partir de ${threshold} $ CA de marchandises après rabais, avant l’utilisation de points ou de crédit. Le service et les frais disponibles dépendent de l’adresse. ${link('/shipping-policy', 'Consulter la politique d’expédition (anglais)')}.</p>`
      : `<p>Eligible standard and economy shipping in Canada is free from CA$${threshold} in merchandise after discounts, before points or store credit. Available services and charges depend on the address. ${link('/shipping-policy', 'Read the shipping policy')}.</p>`;
    if (appendSection(document, main, 'current-shipping-basis', heading, body)) changes.push('current-shipping-eligibility');
  }

  if (route === '/coas' || route === '/product/bpc-157' || route === '/ca/product/bpc-157') {
    const location = route === '/coas' ? main.querySelector('.page-intro') : main.querySelector('#product-report-title')?.parentElement;
    if (location && !main.querySelector('[data-report-reading-path]')) {
      const details = document.createElement('details');
      details.dataset.reportReadingPath = '';
      details.innerHTML = '<summary>How to interpret a supplier report</summary><p>First <a href="/research-documentation/reading-a-coa">compare the issuer’s result with its acceptance criterion</a>. For a percentage, <a href="/research-documentation/purity-identity-and-assay">check whether the denominator is response area or mass</a>. To assess a particular vial, <a href="/research-documentation/report-traceability">match both the sample and lot identifiers</a>.</p>';
      const reference = location.closest('[data-product-reference]');
      if (reference) reference.after(details);
      else location.append(details);
      changes.push('contextual-guide-links');
    }
  }
  if (route === '/testing-process' && appendSection(document, main, 'supplier-report-methods', 'How to evaluate a peptide purity test',
    '<p>PURE publishes supplier-provided analytical records. To review a result, <a href="/research-documentation/reading-a-coa">read the laboratory’s sample and acceptance criterion</a>, then <a href="/research-documentation/purity-identity-and-assay">identify what the reported percentage measures</a>. A chromatographic response, an identity assignment and a calibrated amount answer different questions.</p><p>For a particular vial, <a href="/research-documentation/report-traceability">check which identifiers connect the sample to the lot</a>. A source linked from the <a href="/coas">report library</a> alone does not establish that an order contains that lot.</p>')) changes.push('documented-supplier-methods');

  const slug = route.startsWith('/research-documentation/') ? route.slice('/research-documentation/'.length) : '';
  if (collectionCopy[route] && applyCollectionCopy(document, main, collectionCopy[route])) changes.push('collection-context');
  if (editions[slug] && main.querySelector('.ed-article') && applyScientificEdition(document, main, editions[slug])) changes.push('material-scientific-review');
  if (guideEnhancements[slug] && main.querySelector('.ed-article')) {
    const addition = guideEnhancements[slug];
    if (appendSection(document, main, 'practical-review', addition.heading, addition.body())) {
      changes.push('specific-evidence-review-addition');
      if (addition.reference) {
        const section = main.querySelector('[data-editorial-section="practical-review"]');
        const citation = document.createElement('p');
        citation.innerHTML = source(addition.reference.url, addition.reference.title);
        section.append(citation);
        recordScientificReview(document, section, {reviewed: addition.reviewed, citations: [addition.reference.url]});
      }
    }
  }
  if (relatedResources[slug] && main.querySelector('.ed-article')) {
    if (appendSection(document, main, 'related-practical-resources', 'Practical reference resources', resourceLinks(relatedResources[slug]))) changes.push('related-current-resource-links');
  }
  if (main.querySelector('.ed-article') && !main.querySelector('[data-editorial-author]')) {
    const byline = document.createElement('p');
    byline.className = 'ed-topic';
    byline.dataset.editorialAuthor = '';
    byline.textContent = 'Published by PURE with automated editorial assistance. Use the cited documents to check the scope, methods and limitations of each reference.';
    (main.querySelector('[data-guide-sources]') || main.querySelector('.ed-article')).append(byline);
    changes.push('accurate-publisher-and-assistance-disclosure');
  }

  if (entry?.indexable === false && (route.startsWith('/assortment/') || route.startsWith('/collections/'))) {
    document.documentElement.dataset.editorialIndexing = 'noindex';
    const scope = main.querySelector('.merch-page') || main;
    const concept = /cosmetic|shampoo|conditioner|cream|balm|serum|skin|hair|body|face/i.test(route);
    if (!scope.querySelector('[data-editorial-concept]')) {
      const note = document.createElement('p');
      note.className = 'merch-note';
      note.dataset.editorialConcept = '';
      note.textContent = concept
        ? 'This is a packaging or assortment enquiry reference. A concept image does not establish an available finished product, its formula, testing or stock. PURE must confirm any proposed item before an order can be made.'
        : 'This page helps prepare an itemized enquiry. It does not establish a stocked bundle or an approved combined use. Confirm each material, size, quantity, documentation and quoted terms separately.';
      const hero = scope.querySelector('header');
      if (hero) hero.after(note); else scope.prepend(note);
      changes.push('concept-and-enquiry-scope');
    }
  }

  for (const button of main.querySelectorAll('[data-ed-jump]')) {
    const target = document.getElementById(button.dataset.edJump);
    if (target) {
      target.setAttribute('tabindex', '-1');
      button.setAttribute('aria-controls', target.id);
      button.setAttribute('type', 'button');
    }
  }
  for (const form of main.querySelectorAll('form[data-ed-report]')) {
    form.action = '/coas';
    form.method = 'get';
    const input = form.querySelector('input');
    if (input) input.name = 'q';
    changes.push('native-report-search-action');
  }
  for (const form of main.querySelectorAll('form[data-svc-postal],form[data-svc-tier]')) {
    form.dataset.editorialInteractive = '';
    form.noValidate = true;
    let out = form.querySelector('output');
    if (!out) { out = document.createElement('output'); form.append(out); }
    out.id ||= form.hasAttribute('data-svc-postal') ? 'postal-format-result' : 'bulk-tier-result';
    out.setAttribute('role', 'status');
    out.setAttribute('aria-live', 'polite');
    out.setAttribute('aria-atomic', 'true');
    for (const input of form.querySelectorAll('input')) input.setAttribute('aria-describedby', out.id);
    if (form.hasAttribute('data-svc-tier')) {
      form.dataset.bulkTiers = JSON.stringify(quantity.TIERS);
      form.dataset.bulkVersion = quantity.VERSION;
      for (const input of form.querySelectorAll('input[type="number"]')) input.max = '100';
    }
    if (form.hasAttribute('data-svc-postal')) {
      out.textContent = '';
      const explanation = form.nextElementSibling;
      if (explanation?.tagName === 'P') explanation.textContent = form.dataset.french === 'yes'
        ? 'Cette vérification porte sur le format et la région postale de la province. Elle ne confirme ni l’existence de l’adresse, ni la ville, ni la disponibilité d’un service. Utilisez Postes Canada pour rechercher le code postal exact.'
        : 'This checks the format and provincial postal region. It does not confirm an address, city or available delivery service. Use Canada Post to look up the exact postal code.';
    }
    changes.push(form.hasAttribute('data-svc-postal') ? 'bounded-postal-format-check' : 'current-bulk-tier-source');
  }
  return { route, changes: [...new Set(changes)], canonical: canonicalOverrides[route] || null };
}

module.exports = { transformEditorial, canonicalOverrides, canonicalRationales, checkedSources, guideEnhancements, relatedResources };
