'use strict';

// The label guide is a consolidated document. Add the example to its
// existing chapter, preserving both the chapter URL and the page canonical.
const guide = 'https://getpurelabs.com/research-library/cosmetic-labels';
const chapter = 'understanding-a-cosmetic-peptide-on-a-label';
const anchor = 'ghk-cu-copper-tripeptide-1';
const healthCanada = 'https://www.canada.ca/en/health-canada/services/cosmetics/cosmetic-advertising-labelling-ingredients.html';
const review = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13567315/';

function enhance(doc) {
  if (doc.querySelector('link[rel="canonical"]')?.href !== guide) {
    throw Error('Expected the cosmetic label guide');
  }
  const article = doc.getElementById(chapter);
  const intro = doc.querySelector('main > .guide-lead');
  const source = doc.querySelector('script[type="application/ld+json"]');
  const data = JSON.parse(source.textContent);
  const page = data['@graph'].find(item => item.url === guide && item['@type'] === 'CollectionPage');
  const part = page.hasPart.find(item => item['@id'] === guide + '#' + chapter);
  if (!article.querySelector('#' + anchor)) {
    article.querySelector('.pr-section-heading').insertAdjacentHTML('afterend',
      `<section class="pr-section-heading" tabindex="-1" id="${anchor}">
<h3>What is the INCI name for GHK-Cu?</h3>
<p><strong>Copper Tripeptide-1</strong> is the cosmetic ingredient name for GHK-Cu. A <a href="${review}">review in <cite>Molecules</cite></a> pairs the abbreviation with this INCI name. <a href="${healthCanada}">Health Canada explains how INCI names work</a> across different trade names.</p>
<p>Suppose the front of a serum package says “copper peptides” and the ingredient list says “Copper Tripeptide-1”. Record the exact ingredient name and use GHK-Cu as the search term for the literature. If you have only the front panel, leave the specific ingredient unconfirmed.</p>
<p>The name alone gives no concentration or batch result. For a percentage, <a href="#interpreting-peptide-percentages-in-cosmetics">check whether it describes the supplier’s blend or the finished formula</a>. For a test result, <a href="/research-documentation/report-traceability">match the report to the sample and lot</a>.</p>
</section>`);
  }
  if (!intro.querySelector('a[href="#' + anchor + '"]')) {
    intro.insertAdjacentHTML('beforeend', ' <a href="#' + anchor + '">See the GHK-Cu label example</a>.');
  }
  part.citation = [...new Set([...(part.citation || []),review,healthCanada])];
  source.textContent = JSON.stringify(data).replaceAll('<','\\u003c');
}
module.exports = {enhance};
