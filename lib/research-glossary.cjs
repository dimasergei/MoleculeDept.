'use strict';

// Original plain-language explanations. The linked authorities define the
// underlying quantities and terminology; they do not endorse PURE products.
const glossarySources = {
  glossaryPeptides: {title: 'IUPAC Gold Book: peptides', url: 'https://goldbook.iupac.org/terms/view/P04479'},
  glossaryResidues: {title: 'IUPAC Gold Book: amino-acid residue', url: 'https://goldbook.iupac.org/terms/view/A00279'},
  glossarySequence: {title: 'IUPAC and IUBMB: peptide structure and nomenclature', url: 'https://iupac.qmul.ac.uk/AminoAcid/A1113.html'},
  glossaryPrefixes: {title: 'NIST: Metric SI Prefixes', url: 'https://www.nist.gov/pml/owm/metric-si-prefixes'},
  glossaryVolume: {title: 'NIST: SI Units — Volume', url: 'https://www.nist.gov/pml/owm/si-units-volume'},
  glossaryMassConcentration: {title: 'IUPAC Gold Book: mass concentration', url: 'https://goldbook.iupac.org/terms/view/M03713'},
  glossaryAmountConcentration: {title: 'IUPAC Gold Book: amount concentration', url: 'https://goldbook.iupac.org/terms/view/A00295'},
  glossaryMolarMass: {title: 'IUPAC Gold Book: molar mass', url: 'https://goldbook.iupac.org/terms/view/12214'},
  glossaryDilution: {title: 'Merck / Sigma-Aldrich: Solution Dilution Calculator', url: 'https://www.sigmaaldrich.com/US/en/support/calculators-and-apps/solution-dilution-calculator'},
  glossaryChromatogram: {title: 'IUPAC Gold Book: chromatogram', url: 'https://goldbook.iupac.org/terms/view/C01071'},
  glossaryArea: {title: 'Agilent OpenLab CDS 2.8: Data Analysis Reference Guide, Area%', url: 'https://www.agilent.com/cs/library/usermanuals/public/CDS_v2.8_DataAnalysisReferenceGuide_en.pdf'},
  glossaryValidation: {title: 'FDA / ICH Q2(R2): Validation of Analytical Procedures', url: 'https://www.fda.gov/media/161201/download'},
  glossaryPurity: {title: 'IUPAC Gold Book: chemical purity', url: 'https://goldbook.iupac.org/terms/view/08014'},
  glossaryMassToCharge: {title: 'IUPAC Gold Book: mass-to-charge ratio', url: 'https://goldbook.iupac.org/terms/view/M03752'},
  glossaryDetection: {title: 'IUPAC Gold Book: limit of detection', url: 'https://goldbook.iupac.org/terms/view/L03540'},
  glossaryQuantification: {title: 'IUPAC Gold Book: limit of quantification', url: 'https://goldbook.iupac.org/terms/view/08022'},
  glossaryWorkingInterval: {title: 'IUPAC Gold Book: working interval', url: 'https://goldbook.iupac.org/terms/view/08051'},
  glossaryUncertainty: {title: 'NIST TN 1297: Combined Standard Uncertainty', url: 'https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-5-combined-standard-uncertainty'},
  glossaryTraceability: {title: 'NIST: Metrological Traceability', url: 'https://www.nist.gov/metrology/metrological-traceability'}
};

const guide = slug => '/research-documentation/' + slug;
const tool = slug => '/research-tools/' + slug;
const link = (href, label) => ({href, label});
const terms = [
  {slug: 'peptide', term: 'Peptide', definition: 'A molecule containing at least two amino-acid units connected through peptide bonds.', context: 'The name of a peptide does not state its sample quantity or analytical purity.', sources: ['glossaryPeptides'], related: [link(guide('what-are-peptides'), 'Peptide bonds and sequences')]},
  {slug: 'amino-acid-residue', term: 'Amino-acid residue', definition: 'An amino-acid unit as it appears within a peptide chain after bond formation.', context: 'Residue count and sequence order describe different features.', sources: ['glossaryResidues'], related: [link(guide('what-are-peptides'), 'Understanding residues')]},
  {slug: 'sequence', term: 'Sequence', definition: 'The ordered list of residues in a peptide, conventionally read from the amino end toward the carboxyl end.', context: 'Changing the order can change the molecule without changing its overall formula.', sources: ['glossarySequence'], related: [link(guide('what-are-peptides'), 'Gly–Ala and Ala–Gly example')]},
  {slug: 'n-terminus', term: 'N-terminus', definition: 'The amino end of an ordinary linear peptide chain.', context: 'Conventionally the starting end when writing its sequence.', sources: ['glossarySequence'], related: [link(guide('what-are-peptides'), 'Reading a linear sequence')]},
  {slug: 'c-terminus', term: 'C-terminus', definition: 'The carboxyl end of an ordinary linear peptide chain.', context: 'Record a stated terminal modification with the sequence.', sources: ['glossarySequence'], related: [link(guide('what-are-peptides'), 'Reading a linear sequence')]},
  {slug: 'volume', term: 'Volume', definition: 'The three-dimensional space occupied by a material or enclosed by a boundary.', context: 'The SI unit is m³; 1 L equals 1 dm³ and 1 mL equals 1 cm³.', sources: ['glossaryVolume'], related: [link(tool('unit-conversion'), 'Volume unit conversion')]},
  {slug: 'si-prefix', term: 'SI prefix', definition: 'A symbol attached to a unit to express a decimal multiple or submultiple.', context: 'Milli (m) means 10⁻³; micro (µ) means 10⁻⁶. Preserve capitalization.', sources: ['glossaryPrefixes'], related: [link(tool('unit-conversion'), 'Mass and volume conversions')]},
  {slug: 'milligram', term: 'Milligram (mg)', definition: 'One thousandth of a gram: 1 mg = 0.001 g.', context: 'It measures mass, so converting it to volume requires additional information.', sources: ['glossaryPrefixes'], related: [link(tool('unit-conversion'), 'Convert mass units')]},
  {slug: 'microgram', term: 'Microgram (µg)', definition: 'One millionth of a gram: 1,000 µg = 1 mg.', context: 'Keep the prefix and unit explicit when transcribing a mass.', sources: ['glossaryPrefixes'], related: [link(tool('unit-conversion'), 'Convert mg and µg')]},
  {slug: 'millilitre', term: 'Millilitre (mL)', definition: 'One thousandth of a litre: 1,000 mL = 1 L.', context: 'A volume unit does not on its own specify the mass of a constituent.', sources: ['glossaryVolume', 'glossaryPrefixes'], related: [link(tool('unit-conversion'), 'Convert volume units')]},
  {slug: 'microlitre', term: 'Microlitre (µL)', definition: 'One millionth of a litre: 1,000 µL = 1 mL.', context: 'The prefix changes scale; it does not change the measured property.', sources: ['glossaryPrefixes'], related: [link(tool('unit-conversion'), 'Convert mL and µL')]},
  {slug: 'mass-concentration', term: 'Mass concentration', definition: 'How much mass of a specified constituent is present per volume of the mixture.', context: 'Examples are mg/mL and g/L. Use final solution volume in the denominator.', sources: ['glossaryMassConcentration'], related: [link(tool('mass-concentration'), 'Mass concentration calculator')]},
  {slug: 'amount-concentration', term: 'Amount concentration (molarity)', definition: 'The amount of a specified constituent, measured in moles, per volume of mixture.', context: 'Commonly expressed as mol/L; converting mass requires the correct molar mass.', sources: ['glossaryAmountConcentration'], related: [link(tool('molar-concentration'), 'Molar concentration calculator')]},
  {slug: 'molar-mass', term: 'Molar mass', definition: 'The mass corresponding to one mole of a specified entity.', context: 'Enter g/mol for the exact chemical form used in the calculation.', sources: ['glossaryMolarMass'], related: [link(tool('peptide-molecular-weight'), 'Calculate average peptide molecular weight'), link(tool('molar-concentration'), 'Using a known molar mass')]},
  {slug: 'final-solution-volume', term: 'Final solution volume', definition: 'The volume of the complete solution after the relevant preparation or dilution.', context: 'A concentration denominator refers to this volume, not automatically to the volume of solvent added.', sources: ['glossaryMassConcentration', 'glossaryDilution'], related: [link(tool('mass-concentration'), 'Mass divided by final volume'), link(tool('dilution'), 'Dilution reference')]},
  {slug: 'dilution-factor', term: 'Dilution factor', definition: 'For a simple dilution, final solution volume divided by the volume of stock transferred.', context: 'With the same conserved constituent, it also equals stock concentration divided by final concentration.', sources: ['glossaryDilution'], related: [link(tool('dilution'), 'C₁V₁ = C₂V₂ calculator')]},
  {slug: 'chromatogram', term: 'Chromatogram', definition: 'A record of a chromatographic measurement, often detector response plotted against time or effluent volume.', context: 'Read the axes, detector and method before interpreting a peak.', sources: ['glossaryChromatogram'], related: [link(guide('purity-identity-and-assay'), 'Chromatograms and reported results')]},
  {slug: 'chromatographic-area-percent', term: 'Chromatographic area percent', definition: 'A peak’s share of the included integrated peak area, multiplied by 100.', context: 'This signal-based percentage does not by itself establish a mass fraction or measured vial content.', sources: ['glossaryArea'], related: [link(guide('purity-identity-and-assay') + '#area-percent', 'Area percentage worked example')]},
  {slug: 'identity', term: 'Identity', definition: 'The analytical question of whether the proposed substance can be distinguished from plausible alternatives.', context: 'A technique name alone does not show what discrimination the procedure demonstrated.', sources: ['glossaryValidation'], related: [link(guide('purity-identity-and-assay'), 'Identity, purity and assay')]},
  {slug: 'assay', term: 'Assay', definition: 'In this analytical context, a determination of a defined analyte’s content or potency using a specified procedure.', context: 'Read its unit, reporting basis, reference and selectivity; a label quantity is a separate entry.', sources: ['glossaryValidation'], related: [link(guide('purity-identity-and-assay'), 'Reading an assay result')]},
  {slug: 'chemical-purity', term: 'Chemical purity', definition: 'The fraction attributable to a stated component on a specified quantity basis.', context: 'Mass fraction, amount fraction and a detector-area percentage should not be treated as interchangeable.', sources: ['glossaryPurity'], related: [link(guide('purity-identity-and-assay'), 'Which purity basis?')]},
  {slug: 'mass-to-charge-ratio', term: 'Mass-to-charge ratio (m/z)', definition: 'The mass-spectrometric quantity relating an ion’s mass to its charge number under the stated convention.', context: 'Interpret a reported m/z with its charge state and ion assignment.', sources: ['glossaryMassToCharge'], related: [link(guide('purity-identity-and-assay') + '#mass-spectrum', 'Reading a mass spectrum')]},
  {slug: 'limit-of-detection', term: 'Limit of detection (LOD)', definition: 'A procedure-dependent level at which detection is supported with the specified certainty.', context: 'A result reported as not detected is not a measured numerical zero.', sources: ['glossaryDetection'], related: [link(guide('measurement-uncertainty-and-detection-limits'), 'Detection limits and qualifiers')]},
  {slug: 'limit-of-quantification', term: 'Limit of quantification (LOQ)', definition: 'A lower or upper measured-value boundary that meets specified quantitative fitness requirements.', context: 'Record the criterion, unit and whether the stated limit is lower or upper.', sources: ['glossaryQuantification'], related: [link(guide('measurement-uncertainty-and-detection-limits'), 'Detection versus quantification')]},
  {slug: 'working-interval', term: 'Working interval', definition: 'The range over which a measurement system supports acceptable uncertainty under defined conditions.', context: 'Its lower and upper quantification boundaries are not the same concept as a detection limit.', sources: ['glossaryWorkingInterval'], related: [link(guide('measurement-uncertainty-and-detection-limits'), 'Reading analytical ranges')]},
  {slug: 'measurement-uncertainty', term: 'Measurement uncertainty', definition: 'A quantitative expression of uncertainty associated with a measurement result.', context: 'Ask whether the reported value is standard or expanded uncertainty and how it was evaluated.', sources: ['glossaryUncertainty'], related: [link(guide('measurement-uncertainty-and-detection-limits'), 'Interpreting a ± statement')]},
  {slug: 'metrological-traceability', term: 'Metrological traceability', definition: 'A result’s documented relationship to a reference through an unbroken calibration chain with uncertainty contributions.', context: 'This differs from matching a container’s lot identifier to a report.', sources: ['glossaryTraceability'], related: [link(guide('report-traceability'), 'Two meanings of traceability')]}
];

const worksheets = [
  {id: 'coa-review', title: 'COA review worksheet', summary: 'Record document identifiers, individual test results, evidence links and unresolved questions.', html: '/downloads/research/coa-review-worksheet.html', csv: '/downloads/research/coa-review-worksheet.csv'},
  {id: 'supplier-comparison', title: 'Supplier comparison worksheet', summary: 'Compare dated listing observations, cost components and supporting records on the same basis.', html: '/downloads/research/supplier-comparison-worksheet.html', csv: '/downloads/research/supplier-comparison-worksheet.csv'},
  {id: 'record-handoff', title: 'Research record handoff template', summary: 'Track data provenance, source versions, counting rules and unresolved questions for a second reviewer.', html: '/downloads/research/record-handoff-worksheet.html', csv: '/downloads/research/record-handoff-worksheet.csv'}
];

const sourceLink = id => `<a href="#source-${id}">${glossarySources[id].title}</a>`;
const glossary = {
  route: '/research-glossary',
  title: 'Scientific Glossary for Peptide Records and Laboratory Calculations',
  description: 'Plain-language definitions for peptide sequences, mass and volume units, concentration, analytical results, uncertainty and traceability, with primary sources.',
  modified: '2026-12-10',
  sources: [...new Set(terms.flatMap(term => term.sources))],
  body: `<p class="guide-lead">Use these ${terms.length} terms while reading a report, checking a sequence or following a laboratory calculation. Each explanation links to its primary terminology reference and a practical guide or tool.</p>
<nav class="glossary-index" aria-label="Glossary terms"><ul>${terms.map(term => `<li><a href="#${term.slug}">${term.term}</a></li>`).join('')}</ul></nav>
${terms.map(term => `<section class="glossary-term" aria-labelledby="${term.slug}"><h2 id="${term.slug}">${term.term}</h2><p>${term.definition}</p><p>${term.context}</p><p class="glossary-reference">Reference: ${term.sources.map(sourceLink).join('; ')}.</p><p>Continue: ${term.related.map(item => `<a href="${item.href}">${item.label}</a>`).join(' · ')}.</p></section>`).join('\n')}
<h2 id="using-this-glossary">Using the terminology</h2><p>These are original educational explanations, not substitutes for a method’s full definition or conditions. For a particular result, keep the original report’s wording, unit and qualifiers. Published by PURE with AI assistance and source checking; no independent scientific or clinical review is claimed.</p>`
};

module.exports = {glossary, glossarySources, terms, worksheets};
