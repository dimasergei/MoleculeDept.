'use strict';

// Keep the lists explicit. A newly published article requires an editorial decision.
const origin = 'https://getpurelabs.com';
const prefix = '/research-documentation/';
const hubs = [
  {route: '/research-library/purchasing', title: 'Research orders and receiving records',
    description: 'Follow a purchase from the first quotation to a receiving log. Check currency, documentation, import conditions and delivery records.',
    slugs: [
      'what-drives-a-peptide-quotation',
      'compare-price-per-milligram',
      'currency-and-order-totals',
      'waterloo-orders',
      'research-peptide-purchasing-risk-review',
      'comparing-domestic-and-imported-supply',
      'customs-documents-research-materials',
      'peptide-tariff-classification-canada',
      'import-eligibility-for-peptide-products',
      'checking-peptide-product-status-in-canada',
      'canadian-peptide-patent-records',
      'biosimilar-status-and-research-peptides',
      'what-gmp-evidence-covers',
      'qualifying-an-api-source',
      'receiving-a-bulk-peptide-order',
      'laboratory-reorder-point-register',
    ]},
  {route: '/research-library/measurement', title: 'Analytical methods and reference standards',
    description: 'Read measurement units, chromatography data, calibration records and identity evidence together. Check what each method can establish.',
    slugs: [
      'mass-units-on-labels',
      'choosing-evidence-for-peptide-characterisation',
      'compare-chromatograms',
      'reading-peptide-chromatography-reports',
      'interpreting-lc-uv-and-lc-ms',
      'reading-purity-and-potency-results',
      'reference-material-certificate-values',
      'internal-standards-and-peptide-quantitation',
      'what-confirms-a-peptide-sequence',
      'interpreting-secondary-structure',
      'interpreting-a-peptide-elisa',
      'read-an-endotoxin-result',
      'evaluating-independent-laboratory-reports',
    ]},
  {route: '/research-library/laboratory-records', title: 'Sample records, handling and stability',
    description: 'Compare laboratory records for sample identity, storage, stability and handling. Trace differences between lots and identify gaps in the evidence.',
    slugs: [
      'traceable-research-material-library',
      'comparing-peptide-lots',
      'dry-vial-or-solution-labelling',
      'interpreting-a-peptide-stock-record',
      'reading-buffer-specifications',
      'dmso-in-peptide-assay-records',
      'bacteriostatic-water-and-research-diluents',
      'reading-a-reconstitution-specification',
      'visible-solids-in-peptide-samples',
      'interpreting-ph-stability-data',
      'peptide-adsorption-and-sample-recovery',
      'interpreting-peptide-light-exposure-data',
      'half-life-in-peptide-stability-studies',
      'evidence-of-peptide-degradation',
      'comparing-peptide-stability-studies',
      'whmis-reading-peptide-hazards',
      'peptide-handling-documents-and-hazard-communication',
      'laboratory-needle-gauge-and-instrument-fit',
      'reading-sterile-filtration-claims',
      'contamination-events-and-material-traceability',
    ]},
  {route: '/research-library/study-design', title: 'Peptide study design and evidence',
    description: 'Review the study model, controls, endpoints and limits of a published result. Distinguish observations in different experimental settings.',
    slugs: [
      'classifying-research-peptide-materials',
      'peptide-and-growth-factor-terminology',
      'peptide-drug-classes-and-evidence',
      'what-a-peptide-study-protocol-should-record',
      'reproducibility-records-for-peptide-studies',
      'interpreting-in-vitro-peptide-studies',
      'reading-cell-model-peptide-studies',
      'reading-animal-study-evidence',
      'reading-a-rare-disease-peptide-trial',
      'incubation-times-in-research-papers',
      'reading-concentration-response-curves',
      'evaluating-peptide-synergy-claims',
      'reading-metabolic-signalling-studies',
      'peptides-as-diagnostic-assay-reagents',
      'what-a-lead-optimization-result-shows',
    ]},
  {route: '/research-library/cosmetic-labels', title: 'How to read ingredients on cosmetic products',
    description: 'Read a cosmetic ingredient list, identify INCI names and check the Canadian Cosmetic Ingredient Hotlist. Learn what ingredient order can tell you.',
    slugs: [
      'read-cosmetic-ingredient-lists',
      'understanding-a-cosmetic-peptide-on-a-label',
      'decoding-peptide-ingredient-names',
      'obtaining-an-inci-name',
      'palmitoyl-peptide-ingredient-names',
      'acetyl-hexapeptide-eight-label-name',
      'ingredient-declarations-for-peptide-cosmetics',
      'interpreting-peptide-percentages-in-cosmetics',
      'anti-aging-cosmetic-ingredient-lists',
      'fragrance-free-peptide-cosmetic-labels',
      'selecting-finished-peptide-cosmetics',
      'classifying-canadian-cosmetic-claims',
      'canadian-finished-cosmetic-label-review',
      'checking-canada-cosmetic-ingredient-hotlist',
      'canadian-cosmetic-notification-record',
      'reading-iso-22716-scope',
    ]},
  {route: '/research-library/formulation', title: 'Formulation and stability records',
    description: 'Examine ingredient specifications, formulation briefs, storage studies and preservation evidence for finished cosmetics.',
    slugs: [
      'peptide-serum-development-brief',
      'reviewing-peptide-formulation-development-files',
      'qualifying-cosmetic-peptide-ingredients',
      'assessing-a-private-label-cosmetic',
      'small-batch-cosmetic-test-records',
      'peptide-emulsion-product-brief',
      'peptide-body-lotion-release-file',
      'carrier-oil-cosmetic-specifications',
      'assessing-encapsulated-cosmetic-peptides',
      'evidence-for-peptide-formulation-compatibility',
      'preservation-evidence-for-peptide-cosmetics',
      'cosmetic-preservation-challenge-report',
      'reading-finished-cosmetic-stability-studies',
      'scope-of-cosmetic-shelf-life',
    ]},
  {route: '/research-library/cosmetic-studies', title: 'Evidence in cosmetic studies',
    description: 'Compare ingredient studies with finished product studies. Identify the test conditions, the observed endpoints and the limits of each claim.',
    slugs: [
      'evaluating-finished-cosmetic-performance-tests',
      'evaluating-penetration-enhancer-evidence',
      'reading-in-vitro-skin-absorption',
      'interpreting-a-cosmetic-irritation-assessment',
      'cosmetic-peptides-and-reaction-records',
      'peptide-and-retinoid-label-review',
      'comparing-peptide-and-retinol-cosmetic-claims',
      'assessing-peptides-and-exfoliating-acids',
      'niacinamide-peptide-formula-evidence',
      'vitamin-c-forms-in-peptide-cosmetics',
      'reading-peptide-hair-care-claims',
      'signal-peptide-cream-evidence',
      'reading-a-copper-peptide-serum-label',
      'collagen-peptide-claims-and-studies',
      'copper-peptide-skincare-evidence',
    ]},
  {route: '/research-library/material-identity', title: 'Peptide identity and naming',
    description: 'Check names, fragments and chemical forms against the original studies. Distinguish a material identifier from a result reported in a study.',
    slugs: [
      'bpc-157-reading-the-original-research',
      'tb-500-and-thymosin-naming',
      'bpc-157-and-tb-500-records-compared',
      'kpv-form-and-sample-identity',
      'ghk-cu-copper-complex-identity',
      'ss31-cardiolipin-evidence',
      'ss31-and-motsc-compared',
      'semax-material-identification',
      'selank-and-tuftsin-material-identity',
    ]},
  {route: '/research-library/signalling', title: 'Peptide signalling and sequence references',
    description: 'Use sequence and study references to distinguish related fragments, analogues and signalling materials in laboratory documentation.',
    slugs: [
      'epithalon-research-literature-and-labels',
      'dsip-name-and-evidence',
      'dihexa-identity-and-retraction',
      'comparing-four-growth-signalling-materials',
      'ipamorelin-material-and-study-endpoints',
      'cjc-1295-identifiers-and-dac-designations',
      'sermorelin-1-29-reference',
      'kisspeptin-fragment-identifiers',
      'pt141-bremelanotide-identifiers',
    ]},
  {route: '/research-library/metabolic-research', title: 'Material identifiers in metabolic research',
    description: 'Compare research codes, material classes and study endpoints across the literature on metabolic signalling.',
    slugs: [
      'tirzepatide-material-and-study-identifiers',
      'semaglutide-identity-and-documentation',
      'retatrutide-research-code-and-receptor-profile',
      'aod9604-and-retatrutide-compared',
      'aod9604-fragment-and-chemical-form',
      '5-amino-1mq-material-class',
      'nnmt-inhibitor-and-nad-coenzyme',
      'slu-pp-332-evidence-record',
    ]},
];

const redirects = Object.create(null);
for (const hub of hubs) for (const slug of hub.slugs) {
  if (redirects[prefix + slug]) throw Error('Duplicate guide assignment: ' + slug);
  redirects[prefix + slug] = hub.route + '#' + slug;
}

function destination(href) {
  if (!href || !href.includes(prefix)) return href;
  const url = new URL(href, origin);
  if (![origin, 'https://www.getpurelabs.com'].includes(url.origin)) return href;
  const next = redirects[url.pathname.replace(/(?:\.html|\/)$/, '')];
  if (!next) return href;
  const [route, slug] = next.split('#');
  const section = url.hash ? '--' + url.hash.slice(1) : '';
  return (href.startsWith('/') && !href.startsWith('//') ? '' : origin) + route + url.search + '#' + slug + section;
}

function rewriteLinks(document) {
  for (const link of document.querySelectorAll('a[href*="/research-documentation/"]')) {
    const original = link.getAttribute('href');
    const href = destination(original);
    if (href !== original) link.setAttribute('href', href);
  }
}

// These 148 GUIDs first appeared between production feeds e23b64b4 (12 items)
// and cb0da0c5 (160). Use the latter's production READY timestamp for RSS
// only, not as an editorial date. Keep the snapshot independent of later guides.
const originalRelease = 'Thu, 10 Dec 2026 06:00:47 GMT';
const originalAdditions = new Set(require('./guide-feed-2026-12-10.json').map(slug => origin + prefix + slug));

// Original English stories only. The retired COA and cold-chain routes redirect
// to guides already present, and the French translations are alternate URLs.
const journalRoutes = ['cellular-longevity', 'recovery-protocol', 'focus-stack', 'gut-inflammation',
  'metabolic-architecture', 'micro-dosing', 'winter-edit'].map(slug => '/guides/' + slug);
const activityRoute = '/downloads/research/lot-code-pair-audit.html';
const finalIds = new Set([...journalRoutes, activityRoute].map(route => origin + route));

// A design-only rebuild can start with a complete pre-consolidation feed.
// Keep original GUIDs stable for subscribers and regenerate chapter links even
// for entries already present. Native items carry their own publication dates.
function researchFeed(source, records, finalResources = []) {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM(source, {contentType:'application/xml'});
  try {
    const doc = dom.window.document;
    const channel = doc.querySelector('rss > channel');
    if (!channel) throw Error('Missing research RSS channel');
    const entries = new Map();
    const published = new Set(finalResources.map(resource => origin + resource.route));
    for (const item of channel.querySelectorAll('item')) {
      const id = item.querySelector('guid')?.textContent.trim();
      if (!id || entries.has(id)) throw Error('Invalid or duplicate research GUID: ' + id);
      // A design-only or partial rebuild cannot certify later storefront files.
      if (finalIds.has(id) && !published.has(id)) { item.remove(); continue; }
      entries.set(id, item);
    }
    // Use first RSS inclusion, not editorial revision or subsequent build time.
    const {tools} = require('../../lib/research-tools.cjs');
    const {glossary} = require('../../lib/research-glossary.cjs');
    const routes = new Set(records.map(row => row.url));
    const launch = '2026-12-17';
    const utc = date => new Date(date + 'T12:00:00Z').toUTCString();
    const resources = tools.filter(tool => routes.has(tool.route)).map(tool => [tool, utc(launch)]);
    if (records.some(row => row.url === glossary.route && row.indexable && row.canonical === row.url)) {
      resources.push([glossary, 'Tue, 22 Dec 2026 07:33:08 GMT']);
    }
    const lastBuild = channel.querySelector('lastBuildDate');
    for (const resource of finalResources) resources.push([resource, resource.firstIncluded]);
    const links = new Set([...entries.values()].map(item => item.querySelector('link')?.textContent));
    for (const [resource, firstIncluded] of resources) {
      const id = origin + resource.route;
      const current = entries.get(id);
      if (!current && links.has(id)) throw Error('Conflicting research GUID for ' + id);
      const item = current || doc.createElement('item');
      const date = current?.querySelector('pubDate')?.textContent || firstIncluded;
      item.replaceChildren(element(doc, 'title', resource.title), element(doc, 'link', id),
        element(doc, 'guid', id, {isPermaLink:'true'}), element(doc, 'description', resource.description),
        element(doc, 'pubDate', date));
      if (!current) channel.insertBefore(item, channel.querySelector('item'));
      entries.set(id, item);
      if (lastBuild && Date.parse(lastBuild.textContent) < Date.parse(date)) lastBuild.textContent = date;
    }
    const latest = [launch, ...tools.map(tool => tool.modified)].sort().at(-1);
    if (lastBuild && Date.parse(lastBuild.textContent) < Date.parse(utc(latest))) lastBuild.textContent = utc(latest);
    for (const row of records) {
      if (!row.url.startsWith(prefix)) continue;
      const id = origin + row.url;
      const href = destination(id);
      let item = entries.get(id);
      if (!item) {
        item = doc.createElement('item');
        item.append(element(doc, 'title', row.heading || row.title), element(doc, 'link', href),
          element(doc, 'guid', id), element(doc, 'description', row.description));
        channel.append(item);
        entries.set(id, item);
      }
      item.querySelector('link').textContent = href;
      item.querySelector('guid').setAttribute('isPermaLink', String(id === href));
      if (originalAdditions.has(id) && !item.querySelector('pubDate')) {
        item.append(element(doc, 'pubDate', originalRelease));
      }
    }
    return {xml:'<?xml version="1.0" encoding="UTF-8"?>' + dom.serialize(), count:entries.size};
  } finally { dom.window.close(); }
}

function element(document, tag, text, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// Reword only intact paragraphs in the archived chapters. Exact matches keep
// later source edits, links, citations and markup out of this copy pass.
const chapterCopy = new Map([
  ["Search the current Health Canada Hotlist using the exact ingredient identity and any relevant synonyms. Retain the entry and review date. A trade name can describe a mixture, so check the individual substances in the supplier’s composition declaration.",
   "Copy the ingredient name from the label. Look for it in Health Canada’s current Hotlist. Check other names for the same substance, too. If the supplier uses a trade name for a blend, ask what it contains. Look up each part. Save the entry and the date you checked it."],
  ["A restricted ingredient may have conditions for its concentration, product type, area of use or cautionary labelling. Check the conditions together against the actual finished product, including whether it remains on the skin or is rinsed away.",
   "Read all the limits in the entry. Which products do they cover? Check how much of the ingredient the product contains, where you apply it and what warnings the label needs. A rinse-off shampoo and a leave-on cream may have different limits."],
  ["The Hotlist communicates concerns about ingredients and conditions of use. Absence from the list does not constitute approval. Continue the finished-product safety and classification review, and revisit the record when the list or formula changes.",
   "A missing entry does not mean Health Canada has approved the ingredient. You still need to check the safety of the finished product and how it is classified. Check again if the formula or the Hotlist changes."],
  ["Health Canada’s cosmetic labelling guidance calls for ingredient names from the International Nomenclature of Cosmetic Ingredients, commonly called INCI. Use the exact printed ingredient name when comparing records. Marketing names can refer to a family of materials.",
   "Health Canada’s label guide calls for INCI names. INCI stands for International Nomenclature of Cosmetic Ingredients. Copy the name exactly as printed. A marketing name can cover a whole group of ingredients."],
  ["Use the ingredient list to identify which ingredients are disclosed. If you need a specific concentration or analytical result, ask the manufacturer for documentation that addresses it. Keep a finished cosmetic’s label with its own records when filing research materials.",
   "The list names the ingredients. For an exact concentration or test result, ask the manufacturer for a report. File the label with the records for that product."],
  ["Read the full ingredient declaration on the finished package and copy the peptide name as printed. A front-label term such as copper peptide may describe a family or marketing theme. The ingredient list gives a more specific starting point for a comparison.",
   "Read the full list on the package. Copy the peptide name exactly. A term such as “copper peptide” on the front may cover a whole family. Use the name on the ingredient list to compare products."],
  ["A serum, shampoo and moisturizer are different finished products. Note whether the item is meant to be rinsed off, the advertised cosmetic purpose, and the company identified on the package. These details help distinguish otherwise similar product names.",
   "A serum, shampoo and moisturizer can have similar names. Check whether the label says to rinse the product off. Note what the product claims to do and which company appears on the label."],
  ["Copy the name as printed, including any prefix, numerical suffix and copper designation. A name on the front of a carton can identify a branded complex, while the ingredient list on the back identifies its constituents. Two products using the same headline phrase can therefore have different formulations.",
   "Copy the whole name, including any prefix, number at the end or mention of copper. The front of the box may name a blend. The back lists its parts. Two products with the same wording on the front can have different formulas."],
  ["Ask for the composition declaration for the precise supplier grade. A peptide supplied in a premix may arrive with a carrier, solvent or preservative. Record which components appear on the finished product’s list and flag unexplained differences to the manufacturer.",
   "Ask the supplier what goes into that exact grade. A premix may include a carrier, solvent or preservative. Check each part against the list on the package. Ask the maker about any gaps."],
  ["State the intended external use, leave-on or rinse-off format, proposed packaging and cosmetic appearance claim. Name the peptide raw material and each component of its premix. A trade name alone may conceal carriers or preservatives that belong in the composition record.",
   "Describe the intended external use. Will the product stay on or rinse off? List the planned packaging and the claim about appearance. Name the peptide and each part of its premix. A trade name can hide carriers or preservatives."],
  ["Agree how the manufacturer will identify the finished batch, monitor appearance and physical stability, assess microbial protection and support the planned shelf life. For claims about remaining peptide content, request a suitable analytical result in the finished matrix.",
   "Agree on how the manufacturer will track each batch and check its appearance and stability. Ask how they will assess protection against microbes and support the shelf life. For claims about how much peptide remains, ask for a suitable test of the finished product."],
  ["Identify the intended product form, container and attributes the developer set out to control. A material certificate describes an input. The development file should separately explain the observations on the finished composition.",
   "What form and container did the team choose? Which traits did they aim to control? A material certificate covers an ingredient. Check the development file for what the team saw in the finished product."],
  ["A clear appearance can be documented visually. Chemical stability needs a measurement suitable for the substance and degradation question. A report should make explicit which attributes its data support.",
   "You can see whether a sample looks clear. To check chemical stability, use a test suited to the substance and how it might break down. The report should say which traits the results cover."],
  ["Request the trade name, ingredient breakdown, carrier or solvent if applicable, physical form and specification version. Ask whether a stated percentage describes the peptide itself or the supplier’s premixed raw material. Keep those units attached to the value.",
   "Ask for the trade name, ingredients, physical form and version of the specification. Check for a carrier or solvent. Does the percentage refer to the peptide or the whole premix? Record the value with its units."],
  ["For a Canadian cosmetic, have the responsible formulator or assessor review the proposed materials and finished product against the applicable ingredient rules. A research vial listing or a supplier’s marketing description does not establish finished cosmetic suitability.",
   "For a Canadian cosmetic, ask the formulator or assessor to check the ingredient rules. Have them review both the proposed materials and the finished product. A research vial listing alone cannot show whether an ingredient suits the finished product."],
  ["A study of surface hydration can support a different statement from one measuring the appearance of fine lines. Write down what was measured, how it was measured, the observation period and the actual result. Avoid replacing an endpoint with a broader marketing term.",
   "Skin hydration and the look of fine lines are different outcomes. Record what the team measured, how they measured it and for how long. State the result in those terms. Avoid a broader claim."],
  ["An ingredient supplier’s study and a controlled test of the marketed formulation are different pieces of evidence. Look for the tested formulation, comparator, number of participants and handling of missing observations. A before-and-after image alone leaves these questions open.",
   "Did the team test one ingredient or the formula on sale? Check which formula they used and what they compared it with. How many people took part? How did the team handle missing data? A pair of photos alone cannot answer those questions."],
  ["If a brochure attributes greater penetration to a carrier, identify the otherwise comparable formulation without that carrier. Differences in the tested peptide, concentration, exposure duration or skin preparation can confound the comparison.",
   "Does a brochure say a carrier helps more material pass through skin? Look for a test of a similar formula without the carrier. The peptide, its concentration, the time in contact and how the team prepared the skin can all affect the comparison."],
  ["Ask whether the result describes the material retained on the surface, recovered in skin or detected in receptor fluid. The amounts answer different questions. For a relative improvement, request the absolute result and units for both groups.",
   "Where did the team find the material? It may be on the surface, in the skin or in the receptor fluid. Keep those amounts separate. For a claim of relative improvement, ask for the actual amounts and units in both groups."],
  ["The surface wash, skin sample and receptor fluid represent different destinations for material. A high amount recovered from a surface wash supports a different conclusion from material measured beyond the skin in receptor fluid. Keep the categories separate in a data summary.",
   "Keep three results separate. The wash shows what was on the surface. The skin sample shows what stayed in the skin. The receptor fluid shows what reached the other side."],
  ["A report may track a label, total substance-related material or the intact peptide. Ask what analytical evidence distinguishes intact material from breakdown products. Record the model, exposure duration and formulation next to the result.",
   "What did the test track? It may follow a label, all material linked to the substance or the intact peptide. Ask how the test tells the intact peptide from its breakdown products. Record the model, exposure time and formula with the result."],
  ["Chang and colleagues examined tendon-related biological observations in preclinical work. Read the specific model and measured endpoints before summarizing a finding. A change in an experimental cell or tissue measurement does not establish clinical benefit in a person.",
   "Chang and colleagues studied tendons in preclinical research. Check the model they used and what they measured. A change in cells or tissue alone cannot show a benefit in people."],
  ["Record the material name, stated form, nominal size and source. Paper titles generally do not provide a batch identity or verification of a supplier’s current material. Obtain those details directly from the relevant report or supplier.",
   "List the material, its stated form, the size on the label and the source. A paper’s title rarely tells you which batch a supplier has now or verifies its contents. Check the report or ask the supplier."],
  ["Esposito and colleagues analysed material sold as TB-500 and identified an acetylated fragment corresponding to positions 17–23 of thymosin β4. The reported finding identifies the particular material they examined. It does not settle the identity of every product bearing that label.",
   "Esposito and colleagues tested a sample sold as TB-500. They found an acetylated fragment of thymosin β4. It spans positions 17–23. The finding applies to that sample. Other products with the same label may differ."],
  ["A fragment and its full-length parent can share part of a name while differing in molecular composition. Write down whether a listing identifies the parent, a specific fragment or only a marketing designation. Where identity is uncertain, request the issuer’s description.",
   "A fragment may share a name with the full molecule even though their makeup differs. Check what the listing names. Is it the full molecule, a specific fragment or a trade name? If in doubt, ask the issuer for a description."],
  ["BPC-157 is described as a 15-residue peptide. A published analysis of a product labelled TB-500 identified an acetylated thymosin β4 fragment. When evaluating a different TB-500 listing, ask for the exact material definition before comparing it against the published analysis.",
   "BPC-157 is a peptide with 15 residues. One study found an acetylated fragment of thymosin β4 in a sample sold as TB-500. For another listing, ask what the material is before you compare it with that study."],
  ["One source may report a biological experiment while another confirms chemical identity in purchased material. List the question each source answered, then compare only like endpoints. Neither source establishes a head-to-head efficacy comparison between two current catalogue products.",
   "One study may test a biological effect. Another may check the identity of a sample. Write down the question each one answers. Compare only matching outcomes. These studies cannot tell you how well two current products perform against each other."],
  ["Early discovery literature calls tirzepatide LY3298176. The primary study describes a single molecule with activity at the GIP and GLP-1 receptors. Preserve the code when citing the original paper and the full material name when recording a purchase.",
   "Early papers called tirzepatide LY3298176. The original study describes one molecule that acts at the GIP and GLP-1 receptors. Keep the code when you cite the paper. Use the full name in purchase records."],
  ["The label’s milligram figure is the nominal amount per vial. A model-specific receptor response comes from an experiment and has its own unit and comparator. A package labelled 10 mg and one labelled 20 mg identify different amounts of material, with no implication about a response.",
   "The label gives the stated amount per vial in milligrams. Labels of 10 mg and 20 mg tell you how much each vial is meant to hold. They cannot predict a receptor response. Check the study for the model, units and comparison used to measure that response."],
  ["Semaglutide is a modified GLP-1 analogue. The original discovery paper describes the compound and the reasoning behind its identification. Its chemical modifications are part of the material’s identity, so GLP-1 alone is too broad as a procurement description.",
   "Semaglutide is a modified GLP-1 analogue. The discovery paper describes the changes and why the authors chose this compound. Those changes help identify it. The term “GLP-1” alone is too broad for a purchase record."],
  ["A reference standard, a lyophilized research vial and a named finished medicine can all mention semaglutide. Preserve the full presentation, manufacturer or supplier, labelled amount and intended use in separate fields. Clinical packaging and research packaging require separate records.",
   "The name semaglutide may appear on a reference standard, a freeze-dried research vial or a finished medicine. Keep clinical and research records separate. Give each detail its own field. Include the exact form, maker or supplier, amount on the label and intended use."],
  ["LY3437943 designates the investigational compound described in the retatrutide discovery literature. The published work reports agonist activity at three named receptors. Keeping the code alongside retatrutide distinguishes the paper from general discussions of triple agonists.",
   "The discovery paper calls the study compound LY3437943. It reports that retatrutide acts as an agonist at three receptors. Use the code with the name to distinguish this study from work on other triple agonists."],
  ["“Triple” identifies the number of receptor types in the reported profile. It does not mean three ingredients in a vial or equal activity at each receptor. To compare a paper’s measurements, record the receptor, assay and comparator separately for each value.",
   "“Triple” refers to the three types of receptor in the study. It does not mean the vial holds three ingredients or that each receptor responds equally. For each result, list the receptor, test and point of comparison."]
]);

function addReading(document, view, list, row, slug) {
  if (!row) throw Error('Missing source for ' + slug);
  const source = document.createElement('template');
  source.innerHTML = row.html;
  const body = source.content.querySelector('.ed-article');
  const intro = source.content.querySelector('.ed-hero h1');
  if (!body || !intro) throw Error('Unexpected guide template: ' + slug);
  const name = intro.textContent.trim();
  const li = document.createElement('li');
  li.append(element(document, 'a', name, {href: '#' + slug}));
  list.append(li);
  const article = element(document, 'article', '', {id:slug, class:'pr-chapter', tabindex:'-1', 'aria-labelledby':slug + '--title'});
  article.append(element(document, 'h2', name, {id: 'title'}));
  // The dated edition and the original introductory paragraph are siblings.
  // Move both, otherwise adding a date silently displaces the author's lede.
  while (intro.nextElementSibling?.matches('p')) article.append(intro.nextElementSibling);
  // Preserve the complete body, practical examples, linked sources, related materials and review notes.
  article.append(...body.childNodes, ...source.content.querySelectorAll('.ed-page > .ed-box'));
  for (const heading of article.querySelectorAll('h2:not(#title),h3,h4,h5')) {
    const sub = document.createElement('h' + (Number(heading.localName.slice(1)) + 1));
    for (const attr of heading.attributes) sub.setAttribute(attr.name, attr.value);
    sub.append(...heading.childNodes);
    heading.replaceWith(sub);
  }
  for (const paragraph of article.querySelectorAll(':scope > section[id^="guide-step-"] > p')) {
    if (paragraph.childElementCount) continue;
    const copy = chapterCopy.get(paragraph.textContent);
    if (copy) paragraph.textContent = copy;
  }
  const ids = new Set([...article.querySelectorAll('[id]')].map(n => n.id));
  for (const node of article.querySelectorAll('[id]')) node.id = slug + '--' + node.id;
  for (const node of article.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls],[for],[headers]')) {
    for (const key of ['aria-labelledby','aria-describedby','aria-controls','for','headers']) {
      if (node.hasAttribute(key)) node.setAttribute(key, node.getAttribute(key).split(/\s+/).map(id => ids.has(id) ? slug + '--' + id : id).join(' '));
    }
  }
  for (const a of article.querySelectorAll('a[href^="#"]')) {
    const id = a.getAttribute('href').slice(1);
    if (ids.has(id)) a.href = '#' + slug + '--' + id;
  }
  article.append(element(document, 'a', 'Back to contents', {href:'#contents', class:'pr-back'}));
  view.append(article);
  const reviewed = article.querySelector('[data-editorial-review] time[datetime]')?.getAttribute('datetime');
  const citations = [...new Set([...(row.citations || []), ...Array.from(
    article.querySelectorAll('[data-guide-sources] a[href^="https://"]'), a => a.getAttribute('href')
  ).filter(href => new URL(href).origin !== origin)])];
  return {'@type':'WebPageElement', '@id':origin + redirects[prefix + slug], name,
    ...(reviewed ? {dateModified:reviewed} : {}), ...(citations.length ? {citation:citations} : {})};
}

function renderHub(document, route, archive) {
  const hub = hubs.find(h => h.route === route);
  if (!hub) return false;
  const url = origin + route;
  const main = document.querySelector('main');
  main.classList.add('pure-resource-view', 'pr-chapters');
  main.replaceChildren();
  const nav = element(document, 'nav', '', {'aria-label':'Breadcrumb'});
  nav.append(element(document, 'a', 'Home', {href:'/'}), ' / ', element(document, 'a', 'Research guides', {href:'/research-documentation'}));
  const list = document.createElement('ol');
  const contents = element(document, 'nav', '', {'aria-labelledby':'contents', class:'pr-contents'});
  contents.append(element(document, 'h2', 'Contents', {id:'contents', tabindex:'-1'}), list);
  const compiled = element(document, 'p', 'Collection assembled ', {class:'guide-meta'});
  compiled.append(element(document, 'time', 'December 10, 2026', {datetime:'2026-12-10'}));
  main.append(nav, element(document,'h1',hub.title), compiled, element(document,'p',hub.description,{class:'guide-lead'}), contents);
  const chapters = hub.slugs.map(slug => addReading(document, main, list, archive.get(prefix + slug), slug));
  const related = element(document, 'nav', '', {'aria-label':'More research resources', class:'pr-quick-links'});
  related.append(element(document, 'a', 'All research guides', {href:'/research-documentation'}), element(document, 'a', 'Report lookup', {href:'/coas'}), element(document, 'a', 'Research tools', {href:'/research-tools'}), element(document, 'a', 'Browse the catalog', {href:'/shop'}));
  main.append(related);
  document.title = hub.title + ' | PURE';
  document.querySelector('meta[name="description"]').content = hub.description;
  document.querySelectorAll('script[type="application/ld+json"]').forEach(script => script.remove());
  const graph = document.createElement('script');
  graph.type = 'application/ld+json';
  graph.textContent = JSON.stringify({'@context':'https://schema.org','@graph':[
    {'@type':'CollectionPage','@id':url+'#page',url,name:hub.title,description:hub.description,
      dateModified:'2026-12-10',isPartOf:{'@id':origin+'/#website'},breadcrumb:{'@id':url+'#breadcrumb'},hasPart:chapters},
    {'@type':'BreadcrumbList','@id':url+'#breadcrumb',itemListElement:[
      {'@type':'ListItem',position:1,name:'Home',item:origin+'/'},
      {'@type':'ListItem',position:2,name:'Research guides',item:origin+'/research-documentation'},
      {'@type':'ListItem',position:3,name:hub.title,item:url}
    ]},
    {'@type':'WebSite','@id':origin+'/#website',name:'PURE',url:origin+'/',publisher:{'@id':origin+'/#organization'}},
    {'@type':'Organization','@id':origin+'/#organization',name:'PURE',url:origin+'/'}
  ]}).replaceAll('<','\\u003c');
  document.head.append(graph);
  return true;
}

module.exports = {hubs, redirects, destination, rewriteLinks, renderHub, researchFeed, journalRoutes, activityRoute};
