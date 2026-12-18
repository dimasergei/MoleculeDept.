'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {referenceLinks} = require('../scripts/reference-links.cjs');

test('research source links and structured citations use the same verified destination',()=>{
  const terms = 'https://goldbook.iupac.org/terms/view/';
  const guide = 'https://www.accredia.it/wp-content/uploads/2014/12/EURACHEM-Guide-%E2%80%93-The-Fitness-for-Purpose-of-Analytical-Methods-A-Laboratory-Guide-to-Method-Validation-and-Related-Topics-Third-edition-2025.pdf';
  const sources = [
    ['https://grants.nih.gov/grants/RigorandReproducibilityChart508.pdf',
      'https://grants.nih.gov/policy-and-compliance/policy-topics/reproducibility/guidance'],
    [terms+'C01071','https://doi.org/10.1351/goldbook.C01071'],
    [terms+'08014','https://doi.org/10.1351/goldbook.08014'],
    ['https://www.eurachem.org/index.php/publications/guides/mv',guide],
    ['https://www.eurachem.org/images/stories/Guides/pdf/MV_guide_3rd_ed_V1_EN.pdf',guide],
    ['https://www.personalcarecouncil.org/resources/inci/international-cosmetic-ingredient-nomenclature-committee-inc/',
      'https://www.personalcarecouncil.org/wp-content/uploads/2026/10/INCI-Nomenclature-Conventions-and-Reference-Information_Oct2026.pdf']
  ];
  const render=url=>'<a href="'+url+'">Reference</a><script type="application/ld+json">'+JSON.stringify({citation:[url]})+'</script>';
  for (const [from,to] of sources) {
    assert.equal(referenceLinks(render(from)),render(to));
    assert.equal(referenceLinks(render(to)),render(to));
    assert.equal(referenceLinks(render(from+'/other')),render(from+'/other'));
  }
  for (const key of ['C01071?version=1','C01071#citation','UNKNOWN','08014/plain']) {
    assert.equal(referenceLinks(render(terms+key)),render(terms+key));
  }
});

test('molar mass citations point to the definition in NIST section 8.6.4', () => {
  const {toolSources, tools} = require('../lib/research-tools.cjs');
  const {glossarySources} = require('../lib/research-glossary.cjs');
  assert.deepEqual(toolSources.toolMolarMass, glossarySources.glossaryMolarMass);
  assert.match(toolSources.toolMolarMass.title, /8\.6\.4/);
  assert.equal(toolSources.toolMolarMass.url, 'https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-8');
  for (const tool of tools.filter(t => t.sources.includes('toolMolarMass')))
    assert.match(tool.body, /href="#source-toolMolarMass">NIST definition of molar mass/);
  // This DOI resolves to the Gold Book homepage, not the term.
  const link = '<a href="https://goldbook.iupac.org/terms/view/12214">term</a>';
  assert.equal(referenceLinks(link), link);
});
