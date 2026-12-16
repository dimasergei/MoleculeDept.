'use strict';

const {site} = require('../../config/site.ts');
const {caGuide, frGuide, usGuide, equivalents, languageForRoute} = require('../../lib/public-markets.cjs');

const usGuideTitle = 'Buying Research Peptides in the United States | PURE';
const usGuideDescription = 'Check US ordering eligibility, USD totals, carrier options, customs charges and returns for research materials shipped from Waterloo, Ontario.';
const origin = 'https://getpurelabs.com';

const {reportCoverage} = require('./report-coverage.cjs');

// Keep the Canadian price and label details together without repeating the
// product name or appending a second, static list of current variants.
const canadianSummaries = {
  '/ca/product/bpc-157': 'Compare BPC-157 vial sizes and prices in CAD. Check the labelled strength and lot number against the supplier’s sample report.',
  '/ca/product/pinealon': 'Check Canadian pricing in CAD for Pinealon, the tripeptide Glu-Asp-Arg. Compare the vial label with the available sample documentation.',
  '/ca/product/nad': 'Compare NAD+ vial sizes and prices in CAD. Review the label and supplier reports for the oxidized form of nicotinamide adenine dinucleotide.',
  '/ca/product/bac-3': 'Check the CAD price for 3 mL Reconstitution Solution. Compare the container volume with the 10 mL option and review the laboratory documentation.',
  '/ca/product/bac-10': 'Check the CAD price for 10 mL Reconstitution Solution. Compare the container volume with the 3 mL option and review the laboratory documentation.'
};

// Keep the single material and the two blends distinct. These are label and
// report details, independent of which size or currency is currently selected.
const canadianDetails = {
  '/ca/product/retatrutide': {
    heading: 'Retatrutide in Canada',
    title: 'Retatrutide in Canada | Vial Sizes & CAD Prices',
    description: 'Compare Retatrutide vial sizes and CAD prices in Canada. Check the research code LY3437943 and see which sizes have supplier sample reports.',
    question: 'How do I match a Retatrutide report to a vial?',
    answer: 'Research papers also call Retatrutide LY3437943. For a Canadian catalog entry, compare the name and vial size first. Then check the lot number. A supplier report describes the sample tested, so a matching size alone cannot verify a particular vial.',
    links: [['/research-documentation/reading-a-coa', 'Read a sample report'], ['/research-library/metabolic-research', 'Metabolic research guide']]
  },
  '/ca/product/cjc-ipamorelin': {
    heading: 'CJC/Ipamorelin blend in Canada',
    title: 'CJC/Ipamorelin Blend in Canada | CAD Price',
    description: 'Compare the CJC/Ipamorelin blend with Ipamorelin alone. Check the two amounts on the blend label and the Canadian price in CAD.',
    question: 'How does this blend differ from Ipamorelin alone?',
    answer: 'The blend lists 10 mg of CJC first and 10 mg of Ipamorelin second. The catalog does not specify whether the CJC includes DAC. A report for Ipamorelin alone cannot verify the blend.',
    links: [['/ca/product/ipamorelin', 'Ipamorelin alone'], ['/research-documentation/single-materials-and-blends', 'Compare single ingredients and blends']]
  },
  '/ca/product/bpc-tb-500': {
    heading: 'Wolverine peptide blend in Canada',
    title: 'Wolverine Peptide Blend in Canada | BPC-157 & TB-500',
    description: 'Compare Wolverine sizes and prices in CAD. The label lists BPC-157 and TB-500 in that order. Find the supplier sample under BPC/TB-500.',
    question: 'Why does the Wolverine sample record say BPC/TB-500?',
    answer: 'Wolverine is PURE’s name for the BPC-157 and TB-500 blend. The supplier record lists the 10 mg/10 mg sample as BPC/TB-500. The report ID identifies the document. The printed lot refers to the sample and may differ from the lot on your vial.',
    links: [['/ca/product/bpc-157', 'BPC-157 alone'], ['/ca/product/tb-500', 'TB-500 alone'], ['/research-documentation/report-traceability', 'Check report and lot numbers']]
  },
  '/ca/product/ipamorelin': {
    heading: 'Ipamorelin in Canada',
    title: 'Ipamorelin in Canada | Vial Sizes & CAD Prices',
    description: 'Compare CAD prices for Ipamorelin vials in Canada. Check the size, supplier sample records and how the single ingredient differs from the CJC blend.',
    question: 'Does this listing include CJC?',
    answer: 'This entry lists Ipamorelin alone. Its label gives one amount per vial. The separate CJC/Ipamorelin listing shows an amount for each ingredient.',
    links: [['/ca/product/cjc-ipamorelin', 'CJC/Ipamorelin blend'], ['/faq', 'Frequently asked questions']]
  }
};

function addCanadianDetails(document, main, details) {
  const section = document.createElement('section');
  section.setAttribute('data-canadian-label-guide', '');
  const heading = document.createElement('h2');
  heading.textContent = details.question;
  const answer = document.createElement('p');
  answer.textContent = details.answer;
  const links = document.createElement('p');
  for (const [href, label] of details.links) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    if (links.childElementCount) links.append(' · ');
    links.append(link);
  }
  section.append(heading, answer, links);
  main.querySelector('[data-canadian-label-guide]')?.remove();
  main.append(section);
}

function renderUSGuide(document) {
  const coverage = reportCoverage(require('../../lib/catalog.json'), require('../../data/supplier-coas.json').reports);
  const main = document.querySelector('main');
  main.innerHTML = `<section class="ed-page ed-national">
    <header class="ed-hero"><div><nav class="ed-crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / US buying guide</nav>
    <h1>Buying research peptides in the United States</h1><p>PURE ships eligible research orders to US addresses from Waterloo, Ontario, Canada. Check the item, its supplier documentation and your laboratory’s receiving requirements before requesting a shipping quote.</p></div></header>
    <div class="ed-article">
    <section class="ed-box"><h2>Check the material and intended use</h2><p>Compare the named compound and vial size in the <a href="/shop/research-peptides">research peptide collection</a>. In the <a href="/coas">supplier report library</a>, check the product, strength, laboratory and sample identifier. Ask for the corresponding fulfilled lot if you need to connect that report to your order.</p><p>Laboratory research only. Not for human or animal use. Review the <a href="/research-use-policy">purchaser and use restrictions</a> and confirm your institution can receive the material at its US address.</p></section>
    <section class="ed-box"><h2>Which sizes have a supplier report?</h2>
    <p>The <a href="/coas">report library</a> lists ${coverage.reportCount} supplier reports covering ${coverage.coveredVariantCount} of ${coverage.variantCount} product and size combinations across the full catalog. Several reports can cover the same size.</p>
    <p>For example, a report for a 5 mg vial cannot establish the contents of a 10 mg vial. Even when the size matches, <a href="/research-documentation/reading-a-coa">read the certificate of analysis</a> and <a href="/research-documentation/report-traceability">compare the lot identifiers</a>. If the connection is missing, record the lot as unverified. Use the <a href="/research-documentation/supplier-checklist">supplier checklist</a> to document what you still need.</p></section>
    <section class="ed-box"><h2>Verify your US address and USD total</h2><p>Enter the receiving contact, street and suite or department, city, state and ZIP code. Use the address where the carrier can deliver the parcel. Checkout determines available services for the selected items and destination. A catalog listing alone does not establish US delivery eligibility.</p><p>The US catalog displays US dollars. Before payment, review the order currency, discounted merchandise subtotal, shipping, optional protection, applicable tax and final payable total. Your confirmed checkout quote governs the amount. See the <a href="/research-documentation/currency-and-order-totals">currency and order totals guide</a> and <a href="/payment-options">payment options</a>.</p></section>
    <section class="ed-box"><h2>Plan for dispatch and cross-border transit</h2><p>${site.shipping.processingEstimate} Transit begins when the carrier receives the parcel. Check the estimate for the service offered to your address. Customs review and the receiving location can affect arrival.</p><p>Import duties, brokerage or other destination charges may apply separately. Confirm requirements with your institution and carrier. Read the <a href="/shipping-policy">shipping policy</a> before payment and use <a href="/track-order">order tracking</a> after dispatch.</p></section>
    <section class="ed-box"><h2>Returns and receiving questions</h2><p>Check the <a href="/refund-policy">return eligibility, time limits and exclusions</a> before placing an order. Keep the order confirmation, packaging and vial identifiers. <a href="/contact">Contact PURE</a> if a carrier option is unavailable or the delivered material differs from your records.</p></section>
    </div></section>`;
  document.title = usGuideTitle;
  document.querySelector('meta[name="description"]').content = usGuideDescription;
  document.querySelectorAll('script[type="application/ld+json"]').forEach(script => script.remove());
  const url = origin + usGuide;
  const graph = document.createElement('script');
  graph.type = 'application/ld+json';
  graph.textContent = JSON.stringify({'@context':'https://schema.org','@graph':[
    {'@type':'WebPage','@id':url+'#webpage',url,name:usGuideTitle,description:usGuideDescription,inLanguage:'en-US',isPartOf:{'@id':origin+'/#website'},breadcrumb:{'@id':url+'#breadcrumbs'}},
    {'@type':'BreadcrumbList','@id':url+'#breadcrumbs',itemListElement:[
      {'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:'US buying guide',item:url}
    ]},{'@type':'WebSite','@id':origin+'/#website',url:origin+'/',name:'PURE'}
  ]});
  document.head.append(graph);
}

function publishMarket(document, route, indexableRoutes) {
  const language = languageForRoute(route);
  const main = document.querySelector('main');
  document.documentElement.lang = language;
  if (indexableRoutes.has(route)) document.documentElement.dataset.publicLanguage = language;
  if (language === 'en-US' && main) {
    for (const node of main.querySelectorAll('[lang="en-CA"]')) {
      if (!node.closest('blockquote,cite,q,[hreflang]')) node.lang = language;
    }
  }
  for (const node of document.head.querySelectorAll('link[hreflang],meta[property="og:locale:alternate"]')) node.remove();
  if (route.startsWith('/ca/product/')) {
    const heading = main.querySelector('h1');
    if (!heading) throw Error('Canadian price page requires a product heading: ' + route);
    const details = canadianDetails[route];
    let description = document.head.querySelector('meta[name="description"]');
    if (!description) {
      description = document.createElement('meta');
      description.name = 'description';
      document.head.append(description);
    }
    if (details) {
      heading.textContent = details.heading;
      document.title = details.title + ' | PURE';
      description.content = details.description;
      addCanadianDetails(document, main, details);
    } else {
      const label = heading.textContent.trim().replace(/ — Canadian pricing$/, '');
      heading.textContent = label + ' — Canadian pricing';
      document.title = label + ' Canadian Pricing | PURE';
      const prefix = 'Compare ' + label + ' prices in CAD. ';
      if (canadianSummaries[route]) description.content = canadianSummaries[route];
      else if (!description.content.startsWith(prefix)) description.content = prefix + description.content;
    }
  }
  const peers = equivalents(route, indexableRoutes);
  const fallback = peers['en-US'] || peers['en-CA'];
  const alternates = fallback ? {...peers, 'x-default':fallback} : peers;
  for (const [lang, path] of Object.entries(alternates)) {
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.hreflang = lang;
    link.href = origin + path;
    document.head.append(link);
    if (lang !== language && lang !== 'x-default') {
      const meta = document.createElement('meta');
      meta.setAttribute('property','og:locale:alternate');
      meta.content = lang.replace('-', '_');
      document.head.append(meta);
    }
  }
  if (![usGuide, caGuide, frGuide, '/shop', '/shipping-policy', '/shop/research-peptides'].includes(route) || !main) return;
  main.querySelector('.pure-market-guides')?.remove();
  const french = route === frGuide;
  const nav = document.createElement('nav');
  nav.className = 'pure-market-guides';
  nav.setAttribute('aria-label', french ? 'Guides d’achat par pays' : 'Buying guides by destination');
  const guides = [[usGuide, french ? 'États-Unis (anglais)' : 'US buying guide'], [caGuide, french ? 'Canada (anglais)' : 'Canadian buying guide'], [frGuide, 'Guide canadien en français']];
  for (const [path, label] of guides.filter(([path]) => path !== route)) {
    const link = document.createElement('a');
    link.href = path;
    link.textContent = label;
    link.hreflang = languageForRoute(path);
    if (path === frGuide) link.lang = 'fr-CA';
    nav.append(link);
  }
  const intro = main.querySelector('.shop-intro,.ed-hero,.pure-policy-intro');
  if (intro) intro.after(nav);
  else main.append(nav);
}

module.exports = {renderUSGuide, publishMarket};
