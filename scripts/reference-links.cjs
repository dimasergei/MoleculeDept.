'use strict';

// The research library combines archived chapters, newer articles and
// structured citations. Publish the same permanent identifier in all three.
const goldBookTerms = new Set([
  '08014','08022','08051','09050','12214','12466','A00279','A00295',
  'C01071','C01075','E02065','H02716','L03540','M03713','M03749',
  'M03752','P04479','P04524','P04795','R05359','S05530','S05740'
]);
// Both Eurachem endpoints have rate-limited crawls. Accredia publishes
// the same English third edition (2025), including the original pagination.
const guide = 'https://www.accredia.it/wp-content/uploads/2014/12/EURACHEM-Guide-%E2%80%93-The-Fitness-for-Purpose-of-Analytical-Methods-A-Laboratory-Guide-to-Method-Validation-and-Related-Topics-Third-edition-2025.pdf';
const conventions = 'https://www.personalcarecouncil.org/wp-content/uploads/2026/10/INCI-Nomenclature-Conventions-and-Reference-Information_Oct2026.pdf';

function referenceLinks(html) {
  return html
    .replace(/https:\/\/grants\.nih\.gov\/grants\/RigorandReproducibilityChart508\.pdf(?=["'])/g,
      'https://grants.nih.gov/policy-and-compliance/policy-topics/reproducibility/guidance')
    .replace(/https:\/\/goldbook\.iupac\.org\/terms\/view\/([A-Z0-9]+)(?=["'])/g,
      (url,term)=>goldBookTerms.has(term) ? 'https://doi.org/10.1351/goldbook.'+term : url)
    .replace(/https:\/\/www\.eurachem\.org\/index\.php\/publications\/guides\/mv(?=["'])/g,guide)
    .replace(/https:\/\/www\.eurachem\.org\/images\/stories\/Guides\/pdf\/MV_guide_3rd_ed_V1_EN\.pdf(?=["'])/g,guide)
    .replace(/https:\/\/www\.personalcarecouncil\.org\/resources\/inci\/international-cosmetic-ingredient-nomenclature-committee-inc\/(?=["'])/g,conventions)
    .replaceAll('PCPC · International Cosmetic Ingredient Nomenclature Committee</a>', 'PCPC · INCI nomenclature conventions (PDF)</a>')
    .replaceAll('Eurachem · Fitness for purpose of analytical methods</a>', 'Eurachem · Fitness for purpose of analytical methods (PDF)</a>');
}
module.exports = {referenceLinks};
