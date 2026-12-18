'use strict';

const {comparisonSources, makeCompoundComparisons} = require('./compound-comparisons.cjs');
const {renderRubric} = require('./supplier-verification-rubric.cjs');

// Editorial dates describe content changes, never the build or crawl time.
const coaReadingFaq = [
  [
    "What identifies the document?",
    "Use the COA UID to identify the issuer’s document version. The sample ID identifies the submitted sample, and the printed lot belongs to a separate field. Record all three."
  ],
  [
    "How do I tell a specification from a result?",
    "The specification says what is required. The result says what the lab reported for that sample and method. In this example the specification is at least 98.0%, and the reported result is 99.64%."
  ],
  [
    "Does RP-HPLC purity tell me the amount in the vial?",
    "No. This report gives a purity result by RP-HPLC. The amount in the sample name is a label description; the report does not include a measured milligram-content result."
  ],
  [
    "Can this report verify the lot I received?",
    "Only a documented link between the received vial, the relevant lot and the report can establish that relationship. The worked example is a supplier reference with no documented link to a fulfilled PURE order."
  ],
  [
    "What if a test or field is missing?",
    "Record it as not reported. Do not infer sterility, endotoxin, identity confirmation or another result from an unrelated passing test."
  ]
];
const updated = '2026-12-08';
const hub = '/research-documentation';
const sequenceFigure = {
  image: '/assets/peptide-sequence-comparison.png', type: 'image/png', width: 1600, height: 900,
  alt: 'Gly–Ala has glycine at the amino end and alanine at the carboxyl end. Ala–Gly reverses that order. Both have the formula C5H10N2O3.'
};
const sources = {
  ...comparisonSources,
  sodiumChloride: {title: 'NIST Chemistry WebBook: sodium chloride', url: 'https://webbook.nist.gov/cgi/cbook.cgi?ID=7647-14-5'},
  amountConcentration: {title: 'IUPAC Gold Book: amount concentration', url: 'https://goldbook.iupac.org/terms/view/A00295'},
  siPrefixes: {title: 'NIST: SI prefixes', url: 'https://www.nist.gov/pml/owm/metric-si-prefixes'},
  peptides: {title: 'IUPAC Gold Book, peptides', url: 'https://goldbook.iupac.org/terms/view/P04479'},
  residues: {title: 'IUPAC Gold Book, amino-acid residue', url: 'https://goldbook.iupac.org/terms/view/A00279'},
  sequence: {title: 'IUPAC and IUBMB, peptide structure and nomenclature', url: 'https://iupac.qmul.ac.uk/AminoAcid/A1113.html'},
  bpcTraceExample: {title: 'Optiq Health Labs, BPC 157 5MG report 0327.OPT.260729-R1 (supplier-hosted issuer PDF)', url: 'https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/BPC-157%205mg%20KIZN072426.pdf'},
  araTraceExample: {title: 'Optiq Health Labs, ARA 290 10MG report 0312.OPT.260729-R1 (supplier-hosted issuer PDF)', url: 'https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev/COA/ARA-290%20KIZN072426.pdf'},
  q7: {title: 'FDA / ICH Q7A, section 11.4: Certificates of Analysis', url: 'https://www.fda.gov/regulatory-information/search-fda-guidance-documents/q7a-good-manufacturing-practice-guidance-active-pharmaceutical-ingredients'},
  bpcExample: {title: 'Optiq Health Labs: original BPC-157 report 0292.OPT.260727-R1 (PDF)', url: 'https://optiq.smpltrax.com/api/public/coa/v/MzN4s4aYEtcm2u-dGOTWX-cyka-_mPloYxWSrDKKwFA?format=pdf'},
  bpcExampleRecord: {title: 'Optiq Health Labs: public verification record for 0292.OPT.260727-R1', url: 'https://optiq.smpltrax.com/api/public/coa/v/MzN4s4aYEtcm2u-dGOTWX-cyka-_mPloYxWSrDKKwFA'},
  srm: {title: 'NIST: Standard Reference Material definitions and certificates', url: 'https://www.nist.gov/srm/srm-definitions'},
  purity: {title: 'IUPAC Gold Book: chemical purity', url: 'https://goldbook.iupac.org/terms/view/08014'},
  area: {title: 'Agilent OpenLab CDS 2.8: Data Analysis Reference Guide, Area% calculation', url: 'https://www.agilent.com/cs/library/usermanuals/public/CDS_v2.8_DataAnalysisReferenceGuide_en.pdf'},
  validation: {title: 'FDA / ICH Q2(R2): Validation of Analytical Procedures, sections 3.1.2.1–3.1.2.2', url: 'https://www.fda.gov/media/161201/download'},
  mass: {title: 'IUPAC Gold Book: mass-to-charge ratio', url: 'https://goldbook.iupac.org/terms/view/M03752'},
  traceability: {title: 'NIST: Metrological Traceability, policy and frequently asked questions', url: 'https://www.nist.gov/metrology/metrological-traceability'},
  uncertainty: {title: 'NIST TN 1297: Combined Standard Uncertainty', url: 'https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-5-combined-standard-uncertainty'},
  expanded: {title: 'NIST TN 1297: Expanded Uncertainty', url: 'https://www.nist.gov/pml/nist-technical-note-1297/nist-tn-1297-6-expanded-uncertainty'},
  detection: {title: 'IUPAC Gold Book: limit of detection', url: 'https://goldbook.iupac.org/terms/view/L03540'},
  quantification: {title: 'IUPAC Gold Book: limit of quantification', url: 'https://goldbook.iupac.org/terms/view/08022'},
  workingInterval: {title: 'IUPAC Gold Book: working interval', url: 'https://goldbook.iupac.org/terms/view/08051'},
  chromatogram: {title: 'IUPAC Gold Book: chromatogram', url: 'https://goldbook.iupac.org/terms/view/C01071'},
  lcms: {title: 'Agilent: Basics of LC/MS — a primer', url: 'https://www.agilent.com/en/product/liquid-chromatography-mass-spectrometry-lc-ms/lcms-fundamentals'},
  researchMethods: {title: 'NIH NCCIH: Scientific Articles — Methods and Types of Research', url: 'https://www.nccih.nih.gov/health/know-science/how-to-make-sense-of-a-scientific-journal-article/methods/types-of-research'},
  researchResults: {title: 'NIH NCCIH: Scientific Articles — Results', url: 'https://www.nccih.nih.gov/health/know-science/how-to-make-sense-of-a-scientific-journal-article/results'},
  researchBias: {title: 'NIH NCCIH: Scientific Articles — Minimizing Bias', url: 'https://www.nccih.nih.gov/health/know-science/how-to-make-sense-of-a-scientific-journal-article/methods/minimizing-bias'},
  postal: {title: 'Canada Border Services Agency: Importing goods by mail', url: 'https://www.cbsa-asfc.gc.ca/import/personal-personnel/postal-postale-eng.html'}
};
const ref = (id, label) => `<a href="#source-${id}">${label}</a>`;

const readingGuides = [
  {
    route: hub + '/reading-a-coa',
    title: 'How to Read a Certificate of Analysis',
    description: 'A practical COA reading checklist: identify the sample and lot, separate specifications from results, check methods and units, and record what remains unknown.',
    summary: 'Read the document identifiers, test table and limitations in a consistent order.',
    published: updated, modified: '2026-12-18', reportExample: true, faq: coaReadingFaq, sources: ['q7', 'srm', 'bpcExample', 'bpcExampleRecord'],
    body: `
<p class="guide-lead">A certificate of analysis (COA) connects a reported material or sample with analytical results. Start with the document and sample identifiers, then interpret each result in the context of its method. A percentage alone is not a complete description of a material.</p>
<h2 id="identify">1. Establish which record you are reading</h2>
<p>Write down the material name, batch or lot identifier, report number, issuing organization and relevant dates before comparing results. In the API manufacturing context, ICH Q7 section 11.4 describes batch-specific certificates with identification, release information, tests, acceptance limits, numerical results where applicable and authorization. That guidance has a defined regulatory scope; citing it here does not establish compliance by PURE or any material. ${ref('q7', 'Source: FDA / ICH Q7.')}</p>
<h2 id="test-table">2. Read across the test table</h2>
<div class="guide-table"><table><caption>A reading worksheet, not a universal certificate template</caption><thead><tr><th scope="col">Field</th><th scope="col">Question to record</th></tr></thead><tbody>
<tr><th scope="row">Test and method</th><td>Which property was examined, and which procedure produced this entry?</td></tr>
<tr><th scope="row">Specification</th><td>What criterion was the reported result compared with?</td></tr>
<tr><th scope="row">Result and unit</th><td>What was actually reported, including any qualifier or calculation basis?</td></tr>
<tr><th scope="row">Scope</th><td>Which sample, date and conditions does the conclusion cover?</td></tr>
</tbody></table></div>
<p>For a hypothetical entry, a limit of “at least 95 units” and a result of “97 units” answer different questions. The first is the comparison rule; the second is the observation. Neither tells you what an omitted test would have found. Keep the original unit and qualifiers in your notes instead of reducing the whole row to “passed.”</p>
<section class="guide-report-example" aria-labelledby="report-example">
<h2 id="report-example">Worked example: a published BPC-157 report</h2>
<p>Our supplier-reference library lists report <strong>0292.OPT.260727-R1</strong>. The laboratory’s <a href="${sources.bpcExample.url}">original PDF</a> and <a href="${sources.bpcExampleRecord.url}">public verification record</a> were checked on December 9, 2026. ${ref('bpcExample', 'Report source.')} ${ref('bpcExampleRecord', 'Laboratory record.')}</p>
<div class="guide-table"><table><caption>Fields in this specific report and how to read them</caption><thead><tr><th scope="col">Recorded field</th><th scope="col">Meaning</th></tr></thead><tbody>
<tr data-coa-field><th scope="row">1. Laboratory and client</th><td>Optiq Health Labs, LLC issued the report for Wholesale Peptide Supply. These names identify the parties to the submitted-sample record.</td></tr>
<tr data-coa-field><th scope="row">2. COA UID and revision</th><td>0292.OPT.260727-R1 appears at the foot of the page beside the issue date. Use the full identifier, including the R1 suffix, when checking the document.</td></tr>
<tr data-coa-field><th scope="row">3. Sample name</th><td>BPC-157 10mg appears in the sample-information box. This is the label description, not a separately measured amount.</td></tr>
<tr data-coa-field><th scope="row">4. Sample identifier</th><td>0292.OPT.260727 identifies the submitted sample. Do not substitute the sample ID for the COA UID or for a lot.</td></tr>
<tr data-coa-field><th scope="row">5. Lot number</th><td>1070-TSBN/TSBN-112A is the lot as printed. Keep both parts, the punctuation and the ordering when matching a record.</td></tr>
<tr data-coa-field><th scope="row">6. Received and report dates</th><td>July 27, 2026 is the received date; July 29, 2026 is the report date. Neither date alone identifies a fulfilled shipment.</td></tr>
<tr data-coa-field><th scope="row">7. Test and method</th><td>The only row is for purity by RP-HPLC. It does not list separate sterility, endotoxin, or measured content results.</td></tr>
<tr data-coa-field><th scope="row">8. Specification</th><td>The purity threshold is at least 98.0% (≥98.0%). This is the comparison rule, not a measurement.</td></tr>
<tr data-coa-field><th scope="row">9. Reported result and status</th><td>The result is 99.64% and the row records PASS against the stated criterion. The issuer limits its report to the specific sample tested.</td></tr>
</tbody></table></div>
<p>The results cover the tested sample. This supplier reference has no documented link to PURE inventory or a fulfilled order. Use the <a href="/coas">Testing library</a> and <a href="/product/bpc-157">BPC-157 product record</a> to distinguish an available reference from a report matched to a received lot.</p>
</section>
<h2 id="acceptance-example">Worked decision: does the reported result meet the printed criterion?</h2>
<p>In the 10 mg Optiq report above, the RP-HPLC result of 99.64% exceeds its stated minimum of 98.0% by 1.64 percentage points. A reasonable worksheet entry is “the reported submitted-sample result meets this criterion.” Retain the issuer’s result as printed alongside that interpretation. Neither number gives the measured amount in the vial. The calculation also leaves open whether an order contains that lot. ${ref('bpcExample', 'Read the issuer’s original PDF for report 0292.OPT.260727-R1')}.</p>
<h2 id="certificate-type">3. Recognize the certificate type</h2>
<p>A certified reference material has a particular measurement role. NIST explains that its SRM certificates identify intended use, assigned properties, associated uncertainties, methods and applicable validity information. They can also contain non-certified information, identified separately. Do not assume that every number on any document is a certified value, or that every COA is a reference-material certificate. ${ref('srm', 'Source: NIST SRM definitions.')}</p>
<h2 id="record-limits">4. Keep unresolved questions visible</h2>
<p>Use a short review note: “document identified,” “sample link established,” “test interpreted,” or “clarification needed.” If a lot does not match, a page is missing or a unit is ambiguous, preserve that uncertainty and ask the document issuer for clarification. A neat layout or a large purity number cannot supply missing evidence.</p>
<h2 id="save-review">5. Save observations in a reusable worksheet</h2>
<p>The <a href="/downloads/research/coa-review-worksheet.html">printable COA review worksheet</a> and <a href="/downloads/research/coa-review-worksheet.csv">CSV version</a> separate what the report says from what the reviewer concludes. Keep one row per test, including the original unit, basis and qualifiers. “Not reported” is a useful entry: it preserves a missing assay, uncertainty statement or sample link without inventing a result.</p>
<p>If an entry says “not detected,” “below quantification” or uses a ± expression, consult <a href="${hub}/measurement-uncertainty-and-detection-limits">measurement uncertainty and detection limits</a> before rewriting it. If a term is unfamiliar, use the <a href="/research-glossary">scientific glossary</a> alongside the original document.</p>
<h2 id="common-coa-questions">Common questions about a COA</h2>
${coaReadingFaq.map(([question,answer]) => `<details><summary>${question}</summary><p>${answer}</p></details>`).join("\n")}
<p>This checklist is an aid to reading laboratory records. It does not determine whether a material is authorized, safe or suitable for a particular use. For the next analytical distinction, read <a href="${hub}/purity-identity-and-assay">purity, identity and assay</a>. For record matching, read <a href="${hub}/report-traceability">lot and report traceability</a>, and for the container side of the link, <a href="${hub}/batch-numbers-and-lot-labels">batch numbers and vial labels</a>.</p>`
  },
  {
    route: hub + '/purity-identity-and-assay',
    title: 'Peptide Purity, Identity and Assay',
    description: 'Understand the difference between identity, chromatographic area percentage and assay, including a simple area calculation and questions about measurement basis.',
    summary: 'Separate three analytical questions before comparing percentages or test claims.',
    published: updated, modified: updated, sources: ['purity', 'area', 'validation', 'mass', 'chromatogram', 'lcms'],
    body: `
<p class="guide-lead">Identity, purity and assay describe different analytical questions. Read the named property, method, unit and reporting basis together. A result that answers one question does not automatically answer the others.</p>
<h2 id="area-example">Worked case: check the denominator before interpreting a purity percentage</h2>
<p>Consider an illustrative chromatographic table with a main peak of 9,850 area units and two included minor peaks of 90 and 60 area units. Dividing 9,850 by the sum of the three included areas gives 98.5%. Record it as “98.5% of the integrated response under this method.” If the smaller 60-unit peak were excluded, the same main peak would yield about 99.09%. The change follows from the denominator alone. ${ref('area', 'Agilent’s reference definition of area percentage')}.</p>
<p>This table supplies no calibrated mass, water content or independent identity result. Ask which peaks the report included and how the laboratory identifies the main peak. Transcribe the percentage and the inclusion rule into separate fields on the <a href="/downloads/research/coa-review-worksheet.html">COA review worksheet</a> before comparing it with another method. ${ref('validation', 'ICH Q2(R2), specificity and identification')}.</p>
<h2 id="questions">Three questions to keep separate</h2>
<dl class="guide-definitions">
<dt>Identity: what is being identified?</dt><dd>An identification procedure needs to distinguish the analyte of interest from plausible alternatives. ICH Q2(R2) discusses characteristic properties, comparisons with reference material and challenges from related substances. A technique name alone does not describe that evidence. ${ref('validation', 'Source: ICH Q2(R2), identification.')}</dd>
<dt>Purity: a fraction on which basis?</dt><dd>IUPAC defines chemical purity using a specified component, system and quantity, such as mass fraction or amount fraction. “Percent pure” leaves a question unanswered until that basis is stated. ${ref('purity', 'Source: IUPAC chemical purity.')}</dd>
<dt>Assay: how much of the defined analyte?</dt><dd>Read the reported content or potency with its method and basis. ICH Q2(R2) treats the selectivity of assay, purity and impurity procedures as something to demonstrate, including interference assessment. Those labels should not be substituted for one another. ${ref('validation', 'Source: ICH Q2(R2), assay and purity tests.')}</dd>
</dl>
<h2 id="area-percent">What an HPLC area percentage calculates</h2>
<p>In Agilent OpenLab’s Area% calculation, a peak’s area is divided by the total area of the included peaks and multiplied by 100. This mode uses neither a calibration table nor individual response factors. Interpreting the resulting proportions as relative amounts depends on the components having equal detector responses. ${ref('area', 'Source: Agilent Area% reference, page 138.')}</p>
<div class="guide-note"><h3>A hypothetical calculation</h3><p>Suppose peak A has 980 area units and all included peaks total 1,000 area units. Its area percentage is 980 ÷ 1,000 × 100 = 98%. The arithmetic describes those integrated signals. It does not turn 98 area percent into a measured 98 milligrams, or establish a mass fraction without additional analytical justification.</p></div>
<h2 id="mass-spectrum">What a mass spectrum adds</h2>
<p>Mass spectra report <i>m/z</i> using a defined mass and charge-number convention; an observed value must be read with the ion assignment and charge state. ${ref('mass', 'Source: IUPAC mass-to-charge ratio.')} Whether the full measurement distinguishes the proposed identity is a separate method question; a matching number alone is not a certificate for every property.</p>
<h2 id="hplc-and-lc-ms">HPLC and LC-MS: read the output as well as the technique</h2>
<p>A chromatogram follows a measured response through a separation, commonly against time. A mass spectrum organizes detected ions by <i>m/z</i>. These are different views of a measurement; LC-MS connects a liquid chromatographic separation with mass spectrometric detection. ${ref('chromatogram', 'Source: IUPAC chromatogram.')} ${ref('mass', 'Source: IUPAC mass-to-charge ratio.')} ${ref('lcms', 'Source: Agilent LC/MS fundamentals.')}</p>
<div class="guide-table"><table><caption>Questions that keep a technique label in context</caption><thead><tr><th scope="col">Output in the report</th><th scope="col">Useful question</th><th scope="col">What to keep separate</th></tr></thead><tbody>
<tr><th scope="row">Chromatographic peak or area</th><td>Which detector, integration rules and calculation basis were used?</td><td>A peak fraction and a calibrated mass result.</td></tr>
<tr><th scope="row">Observed mass-to-charge value</th><td>Which ion and charge state were assigned, and what alternatives were assessed?</td><td>A compatible ion signal and a complete identity conclusion.</td></tr>
<tr><th scope="row">Calibrated assay result</th><td>What reference, unit and reporting basis support the amount?</td><td>The measured analyte amount and the label’s stated quantity.</td></tr>
</tbody></table></div>
<p>Use the method’s stated evidence and validation scope to answer these questions. More technique names do not by themselves settle specificity, uncertainty or omitted tests. ${ref('validation', 'Source: ICH Q2(R2).')} The <a href="${hub}/measurement-uncertainty-and-detection-limits">uncertainty and detection guide</a> explains qualifiers that may accompany the result.</p>
<h2 id="compare">A useful comparison note</h2>
<p>For each result, record the property, sample, method, unit, basis and stated limitations. Compare like with like. If two reports use different bases, retain both descriptions and ask how they relate instead of averaging their percentages. If a report contains only an area percentage, label it as such in your notes.</p>
<p>Use the <a href="${hub}/reading-a-coa">COA reading checklist</a> to place these terms in a complete document. The <a href="${hub}/report-traceability">traceability guide</a> explains the separate link between a result and a sample record.</p>`
  },
  {
    route: hub + '/report-traceability',
    title: 'Lot and Report Traceability in Laboratory Records',
    description: 'Can a lot number identify a peptide COA? See which codes repeat across 87 supplier reports and how to narrow 15 records to one sample.',
    summary: 'See why a lot number can match several reports and how the sample name and size narrow the search.',
    published: updated, modified: '2026-12-16', reportExample: true, sources: ['q7', 'traceability', 'araTraceExample', 'bpcTraceExample'],
    body: `
<p class="guide-lead">A lot number alone can point to several certificates of analysis (COAs). Match the material, labelled amount and lot to the issuer’s report number. To connect that sample to an order, check the supplier’s dispatch record against the label you received.</p>
<h2 id="repeated-lot-codes">How often did a lot number match more than one report?</h2>
<p>In PURE’s review of 87 <a href="/coas">supplier reports</a>, 34 records shared a lot code with at least one other report. Another 40 had a code that appeared once. The remaining 13 gave no usable lot code.</p>
<div class="guide-table"><table><caption>Repeated lot codes in PURE’s supplier library on December 16, 2026</caption><thead><tr><th scope="col">Lot as recorded</th><th scope="col">Reports</th><th scope="col">Distinct catalogue products</th></tr></thead><tbody>
<tr><th scope="row">FLL-0629</th><td>16</td><td>14</td></tr>
<tr><th scope="row">KIZN072426</th><td>15</td><td>14</td></tr>
<tr><th scope="row">#031826</th><td>3</td><td>3</td></tr>
</tbody></table></div>
<p>We counted each report ID once, grouped identical lot text across the library and counted distinct product IDs within each group. We set aside entries marked “NA”, “Not provided” or “Not stated”, including those that gave only a laboratory sample number. A repeated code tells you how many records to compare. It cannot establish that the materials came from the same production batch. These counts describe this library alone.</p>
<h2 id="narrow-a-coa-search">How do I find the right sample when two reports name the same peptide?</h2>
<p>Try these searches in the <a href="/coas">supplier report library</a>. The counts below reflect the same December review.</p>
<ol>
<li>Search <strong>KIZN072426</strong>. The lot code returns 15 reports.</li>
<li>Search <strong>KIZN072426 MOTS-C</strong>. Two Optiq Health Labs records remain. Report 0299.OPT.260729-R1 names MOTS-C 10MG and 0305.OPT.260729-R1 names MOTS-C 40MG.</li>
<li>Search <strong>KIZN072426 MOTS-C 40MG</strong>. Only 0305.OPT.260729-R1 remains. Check its original document before copying the report ID into the <a href="/downloads/research/coa-review-worksheet.html">COA review worksheet</a>.</li>
</ol>
<p>That final search identifies one submitted sample. Neither record links the sample to a PURE shipment. Keep the order match open until the supplier documents that link.</p>
<h2 id="shared-lot-example">Worked case: when a lot search returns different materials</h2>
<p>Two published supplier records list KIZN072426. Report 0327.OPT.260729-R1 names BPC 157 5MG; report 0312.OPT.260729-R1 names ARA 290 10MG. A search on the lot text alone can retrieve both. Their distinct report identifiers and labelled sample identities explain why the two hits cannot be substituted for each other. ${ref('bpcTraceExample', 'BPC 157 5MG source record')} · ${ref('araTraceExample', 'ARA 290 10MG source record')}.</p>
<p>In the <a href="/coas">report lookup</a>, search the lot, then confirm the report number, sample name and strength on the issuer document. Save the identifier pair and original link together. To connect either report to a received item, also compare the actual container label and obtain a record that associates it with the order. The shared string and an authentic report leave the delivered-lot link unresolved on their own. ${ref('q7', 'ICH Q7, certificate identifiers')}.</p>
<h2 id="record-chain">Build a record chain</h2>
<p>For a simple review worksheet, put the container or sample record beside the original report. Copy the identifiers exactly, including prefixes and leading zeros. Record the issuing organization, report identifier and revision alongside the lot. Batch identification and certificate authorization are also explicit elements in ICH Q7’s API certificate guidance. ${ref('q7', 'Source: FDA / ICH Q7, section 11.4.')}</p>
<ol>
<li><strong>Identify the material record.</strong> Which sample or lot is under review?</li>
<li><strong>Identify the report.</strong> Which original document is being used, and who issued it?</li>
<li><strong>Record the link.</strong> Which identifier or supporting record connects the two?</li>
<li><strong>Preserve uncertainty.</strong> Which link is missing, conflicting or awaiting clarification?</li>
</ol>
<div class="guide-note"><h3>A mismatch is still a mismatch</h3><p>In a hypothetical example, your sample record says lot “L-014,” while a report says “L-041.” Similar names and similar results do not resolve the difference. Keep both identifiers in the review note and ask the issuer or record owner to clarify the relationship. Do not silently correct the report or relabel the sample to make them agree.</p></div>
<h2 id="measurement-traceability">A different meaning: metrological traceability</h2>
<p>NIST describes metrological traceability as a property of a measurement result: a documented, unbroken calibration chain relates that result to a specified reference, with uncertainty contributions along the chain. It is not a property automatically conferred on a laboratory or instrument. An instrument calibration alone does not establish traceability for every subsequent measurement. ${ref('traceability', 'Source: NIST policy and FAQ 5.1.1.')}</p>
<p>These are different questions: “Does this report belong to this sample?” and “How is this measurement result related to a reference?” A lot match addresses the first. For the second, ask about the specific result, reference, calibration chain and uncertainty. NIST also distinguishes traceability from fitness for a particular purpose. ${ref('traceability', 'Source: NIST traceability guidance.')}</p>
<h2 id="versions">Keep the document history readable</h2>
<p>As a practical recordkeeping approach, retain the original file and record when it was received. If the issuer supplies a corrected version, keep the revision relationship and note what changed. A cropped screenshot can remove context; preserve the complete report when it is available. These suggestions describe a review workflow, not a claim about any organization’s certification.</p>
<h2 id="review-status">Record a status for each link</h2>
<div class="guide-table"><table><caption>A practical vocabulary for a review note</caption><thead><tr><th scope="col">Status</th><th scope="col">Use it when</th><th scope="col">Evidence to retain</th></tr></thead><tbody>
<tr><th scope="row">Documented</th><td>The compared records explicitly establish the link under review.</td><td>The exact matching identifiers and original documents.</td></tr>
<tr><th scope="row">Claimed</th><td>Someone states that a link exists but the supporting record is absent.</td><td>The statement, its source and date.</td></tr>
<tr><th scope="row">Unknown</th><td>A necessary field or record is unavailable.</td><td>The missing field and clarification requested.</td></tr>
<tr><th scope="row">Conflicting</th><td>Available records disagree.</td><td>Both versions, without silently replacing either.</td></tr>
</tbody></table></div>
<p>These are worksheet labels, not accreditation levels. Apply them separately to the container-to-lot link, the lot-to-report link and the report-to-issuer verification. The <a href="/downloads/research/coa-review-worksheet.html">COA review worksheet</a> includes space for those observations and for the question that remains open.</p>
<p>When the record link is clear, continue with the <a href="${hub}/reading-a-coa">COA reading checklist</a> and the explanation of <a href="${hub}/purity-identity-and-assay">purity, identity and assay</a>.</p>`
  },
  {
    route: hub + '/batch-numbers-and-lot-labels',
    title: 'Batch Numbers, Vial Labels and Matching a Report to a Vial',
    description: 'Check whether a peptide COA matches a vial. Use a supplier report to distinguish a laboratory sample ID from a lot number and record a missing link.',
    summary: 'Use a real certificate to separate the sample ID, lot number and report number.',
    published: updated, modified: '2026-12-16', sources: ['q7', 'srm', 'traceability'],
    body: `
<p class="guide-lead">To check whether a certificate of analysis (COA) covers a vial, compare the name, labelled quantity and lot number on the vial with the original report. If the laboratory lists only a sample ID, ask the supplier for a record connecting that sample to the lot you received.</p>
<h2 id="sample-id-without-lot">Can I use a laboratory sample ID as the batch number?</h2>
<p>No. The laboratory assigns a sample ID to the material it receives. You need separate evidence to establish which batch supplied that sample. For example, search <strong>PL-COA-20260909-C02D</strong> in the <a href="/coas">supplier report library</a>. The Prodigy Labs record gives a sample ID but leaves the supplier lot unstated.</p>
<div class="guide-table"><table><caption>How to enter this example in a COA review worksheet</caption><thead><tr><th scope="col">Worksheet field</th><th scope="col">Entry</th></tr></thead><tbody>
<tr><th scope="row">Report number and revision</th><td>PL-COA-20260909-C02D</td></tr>
<tr><th scope="row">Report sample identifier</th><td>202608-LIF-001</td></tr>
<tr><th scope="row">Report lot identifier</th><td>Unknown. The report does not state a supplier lot.</td></tr>
</tbody></table></div>
<p>In the <a href="/downloads/research/coa-review-worksheet.html">printable worksheet</a> or <a href="/downloads/research/coa-review-worksheet.csv">CSV</a>, copy the lot from the container into its own field. Ask the supplier, “Which record links sample 202608-LIF-001 to the lot on my label?” If the lot appears on several certificates, follow the <a href="${hub}/report-traceability#narrow-a-coa-search">three searches for a shared lot code</a>.</p>
<h2 id="why-identifiers">Why the identifier does the work</h2>
<p>In ICH Q7’s guidance for API batch certificates, identification of the batch and authorization of the certificate are explicit elements alongside the test results. ${ref('q7', 'Source: FDA / ICH Q7, section 11.4.')} The pattern is transferable even outside that guidance’s regulatory scope: a result becomes usable about a specific container only when a documented identifier chains the container to the sample that produced the result. Compare the separation of certified values from other information on a reference-material certificate. ${ref('srm', 'Source: NIST SRM definitions.')}</p>
<h2 id="label-fields">Fields to look for on a label</h2>
<div class="guide-table"><table><caption>A record-reading worksheet for a container in hand</caption><thead><tr><th scope="col">Field</th><th scope="col">What it lets you do</th></tr></thead><tbody>
<tr><th scope="row">Material name and stated quantity</th><td>Compare the container description with the product listing and the report heading.</td></tr>
<tr><th scope="row">Batch or lot identifier</th><td>Locate the corresponding sample record and report.</td></tr>
<tr><th scope="row">Date or date code</th><td>Place the container in sequence and detect a stale document.</td></tr>
<tr><th scope="row">Issuing organization</th><td>Establish who can clarify an ambiguous identifier.</td></tr>
</tbody></table></div>
<h2 id="on-receipt">Do this on receipt</h2>
<ol>
<li>Photograph the label before opening anything, so the identifiers survive handling.</li>
<li>Copy each identifier exactly into your record, including prefixes and leading zeros.</li>
<li>Open the report for the stated material and compare the sample description with the label.</li>
<li>Record the comparison result, including “no identifier on container” when that is what you find.</li>
</ol>
<p>Check the saved entry against the label photo. Transposed digits can lead to a different record. Keep both versions of a discrepancy until the issuer clarifies it.</p>
<div class="guide-note"><h3>What a missing batch number leaves unresolved</h3><p>If a container carries no lot identifier, the attached report still describes some sample. It just cannot be shown by identifier to describe this container. That is why “reports exist” and “this vial is covered” are different statements. Ask the issuer whether the identifier exists in another form, such as a packing list or a dispatch record, before treating the link as established.</p></div>
<h2 id="scope">Where this stops</h2>
<p>A matching identifier establishes a record link. It does not add tests the report omitted, and it does not establish metrological traceability for a result. ${ref('traceability', 'Source: NIST traceability guidance.')} Read the report itself with the <a href="${hub}/reading-a-coa">COA reading checklist</a>, and use the <a href="${hub}/supplier-checklist">supplier checklist</a> when comparing sources before an order.</p>`
  },
  {
    route: hub + '/supplier-checklist',
    title: 'A Supplier Checklist Before a Research Order',
    description: 'Twelve checks for comparing supplier evidence, from original reports and lot identifiers to methods, dispatch documentation and discrepancy handling. Includes a printable scorecard.',
    summary: 'Use a twelve-check scorecard to document what suppliers can verify.',
    published: updated, modified: '2026-12-18', sources: ['q7', 'srm', 'validation', 'postal', 'purity'],
    body: `
<p class="guide-lead">Most supplier comparisons collapse into a price column. The questions below are the ones that determine whether anything arriving later can be checked. They are cheap to ask in advance and awkward to ask after a dispute.</p>
${renderRubric()}
<h2 id="supplier-example">Worked supplier comparison: a larger record set can leave the same gap</h2>
<p>Suppose supplier A provides two dated PDFs without a sample identifier. Supplier B provides one issuer record naming the sample and labelled strength, but cannot identify the lot assigned to your proposed order. Supplier B gives you stronger evidence about a specific submitted sample. Neither record set resolves your delivery-lot requirement. In the <a href="/downloads/research/supplier-comparison-worksheet.html">supplier evaluation worksheet</a>, give document verification and assigned-lot evidence separate rows. Open the <a href="${hub}/report-traceability">lot traceability example</a> for the distinction between identifiers.</p>
<h2 id="documents">Document questions</h2>
<ol>
<li><strong>Which document exists, if any?</strong> Ask to see the report for the material and stated quantity before ordering, not after. A page describing how to request one is not the document.</li>
<li><strong>Does it name a sample or batch?</strong> A report with no identifier of its own can still be a report; it just cannot be tied to a container. ${ref('q7', 'Source: FDA / ICH Q7, section 11.4.')}</li>
<li><strong>Which laboratory issued it, and when?</strong> Record the issuing organization and date so a stale document can be recognised.</li>
<li><strong>Which methods produced each entry?</strong> A property without a method is an assertion. ICH Q2(R2) treats identification and the selectivity of assay and purity procedures as things to demonstrate. ${ref('validation', 'Source: ICH Q2(R2).')}</li>
</ol>
<h2 id="claims">Claim questions</h2>
<ol start="5">
<li><strong>Is a headline percentage defined?</strong> Ask which basis the figure uses. IUPAC defines chemical purity against a stated component, system and quantity, so an unqualified percentage is incomplete. ${ref('purity', 'Source: IUPAC chemical purity.')}</li>
<li><strong>What does “certified” describe?</strong> Ask which property is assigned a certified value and under which scheme. NIST reference-material certificates distinguish certified values from other information; the word “certificate” alone does not supply that distinction. ${ref('srm', 'Source: NIST SRM definitions.')}</li>
<li><strong>Which revisions exist?</strong> Ask how a corrected report is issued and whether an earlier version is withdrawn.</li>
</ol>
<h2 id="dispatch">Dispatch questions</h2>
<ol start="8">
<li><strong>Where does the parcel physically leave from?</strong> A domestic dispatch changes the handling between payment and receipt. Goods imported by mail are subject to the same legislative requirements as goods imported by other means, and the postal stream applies its own handling. ${ref('postal', 'Source: CBSA importing by mail.')} Origin is not by itself evidence about a material, but it does change timing, returns and who has to be contacted.</li>
<li><strong>What arrives in the parcel?</strong> Ask whether the applicable report accompanies the shipment and how the container is identified inside it.</li>
</ol>
<h2 id="keep">Keep the answer file</h2>
<p>Retain the label photograph, the original report, the dispatch record and any clarification correspondence together. That file, not the layout of a product page, is what a later comparison or review can actually use. Keep the original file rather than a screenshot so nothing is cropped away.</p>
<h2 id="compare-records">Compare observations on the same basis</h2>
<p>Use the <a href="/downloads/research/supplier-comparison-worksheet.html">supplier comparison worksheet</a> or its <a href="/downloads/research/supplier-comparison-worksheet.csv">spreadsheet-ready CSV</a> to record each supplier’s exact listing, observation date, currency, stated quantity and available documents. Keep listed price, shipping, tax and delivered total in separate fields. If a charge is unknown, leave the total unresolved rather than treating that charge as zero.</p>
<p>Classify evidence as documented, claimed, unknown or conflicting. A report URL supports “a report is available”; it does not automatically support “this shipment matches that report.” Record the source for each claim and apply the same questions to PURE. The twelve-check scorecard measures evidence completeness. Use the notes to show which specific evidence is missing.</p>
<p>One caution on the whole exercise: none of these checks establish that a material is authorized, safe or fit for a particular use, and none of them are an accreditation claim. They are record questions. For a hypothetical comparison, a supplier answering all nine with documents has given you something to review; a supplier answering with adjectives has not.</p>
<p>Continue with the <a href="${hub}/reading-a-coa">COA reading checklist</a>, the <a href="${hub}/batch-numbers-and-lot-labels">label and batch identifier guide</a>, or the explanation of <a href="${hub}/purity-identity-and-assay">purity, identity and assay</a>.</p>`
  },
  {
    route: hub + '/research-use-only-and-who-can-order',
    title: 'Research Use Only: What the Label Does and Does Not Say',
    description: 'What a research-use-only designation changes about the purchaser, the packaging and the questions a supplier can answer, and where human-use assumptions creep in.',
    summary: 'Read a research-use restriction as a scope statement, not a quality statement.',
    published: updated, modified: updated, sources: ['validation', 'purity', 'srm', 'peptides'],
    body: `
<p class="guide-lead">Research use only is a statement about the intended context of a material, not a purity grade and not a marketing position. Reading it correctly prevents two opposite mistakes: treating a reagent as though it were a licensed product, and treating the restriction as though it said nothing about quality.</p>
<h2 id="research-peptides-definition">What are research peptides?</h2>
<p>Research peptides are chains of amino-acid residues linked by peptide bonds that are supplied for laboratory investigation. “Research use only” describes the intended use of the material. It is separate from its identity, purity, suitability for a method or authorization for clinical use. PURE supplies these materials for laboratory research only. Not for human or animal use. ${ref('peptides', 'IUPAC definition of peptides')}.</p>
<h2 id="which-question">Which question does the restriction answer?</h2>
<p>It answers “what is this material offered for?” A research-use designation says the material is supplied for laboratory work. It says nothing on its own about which tests were run, which methods were used or whether a report exists. Those are separate questions with separate documents, which is exactly why a purity figure and a scope statement should not be read as substitutes for one another. ${ref('purity', 'Source: IUPAC chemical purity.')}</p>
<h2 id="purchaser">What it changes about the purchaser</h2>
<p>Because the intended context is research, the relevant paperwork language is analytical rather than clinical. A supplier asking you to confirm research-use acceptance at checkout is documenting scope, not screening for a condition. In practice that means two useful habits:</p>
<ul>
<li>Describe an order by material, stated quantity and record requirements, not by an intended personal routine.</li>
<li>Expect the answer to be framed as what a document does and does not establish, rather than what a material will do.</li>
</ul>
<h2 id="human-assumptions">Where human-use assumptions creep in</h2>
<p>Changing a human-use instruction into laboratory-sounding language does not change its purpose. A research-use statement cannot turn an administration schedule into a laboratory protocol. Keep educational calculations tied to a defined scientific quantity, preserve its unit and basis, and attribute a claim to its original document. ${ref('purity', 'Source: IUPAC chemical purity.')} A concentration calculation describes a mathematical relationship; it does not establish an appropriate personal use.</p>
<div class="guide-note"><h3>A hypothetical sentence, read twice</h3><p>“This material is supplied for research use and is reported at 98 percent” carries two independent facts. The first is a scope statement. The second is a result with an unstated basis. A careful note keeps them apart rather than compressing them into a single claim of suitability.</p></div>
<h2 id="what-to-ask">What to ask instead of “is it good?”</h2>
<ol>
<li>Which document exists for this material and stated quantity?</li>
<li>Which sample or batch does it describe?</li>
<li>Which method produced each reported property?</li>
<li>Does the document distinguish certified values from other information, if it claims any? ${ref('srm', 'Source: NIST SRM definitions.')}</li>
<li>Which properties were not tested?</li>
</ol>
<p>Those five produce a reviewable answer. The fifth is the one most often skipped and the most informative, because an absent test stays absent no matter how the rest of the comparison reads. ${ref('validation', 'Source: ICH Q2(R2), scope of validation.')}</p>
<p>The <a href="${hub}/supplier-checklist">supplier checklist</a> turns these into a pre-order sequence. The <a href="${hub}/reading-a-coa">COA reading checklist</a> covers what to do once a document exists.</p>`
  },
  {
    route: hub + '/what-are-peptides',
    figure: sequenceFigure,
    title: 'What Are Peptides? Amino Acids, Bonds and Sequences',
    description: 'Learn what makes a molecule a peptide, how to read a short peptide sequence, and which details distinguish two samples with similar names.',
    summary: 'Read a peptide sequence and see how a single change can identify a different molecule.',
    published: '2026-12-09', modified: '2026-12-09', sources: ['peptides', 'residues', 'sequence'],
    body: `
<p class="guide-lead">A peptide is a molecule built from two or more amino acids joined by peptide bonds. The smallest example has two amino acids and one bond. A sequence tells you which amino acids are present and how they are arranged. That order matters even in a chain just two units long.</p>
<h2 id="bond">What is a peptide bond?</h2>
<p>Look at the point where one unit joins the next. In an ordinary peptide backbone, the carbon of a carbonyl group on one amino acid is linked to the nitrogen of the next. Chemists call this an amide linkage. Each amino acid unit within the finished chain is called a residue. Two linked glycine residues form the dipeptide glycylglycine, usually written Gly–Gly. Three glycine residues in a simple linear chain give you two peptide bonds. ${ref('peptides', 'IUPAC definition of peptides.')} ${ref('residues', 'IUPAC definition of a residue.')}</p>
<h2 id="sequence">Why does the order of the letters matter?</h2>
<p>Consider glycine and alanine. Gly–Ala and Ala–Gly contain the same two amino acids and have the same molecular formula. They are different molecules. In the first, glycine occupies the amino end of the chain. In the second, alanine occupies that end. By convention, an ordinary linear sequence is written from its amino end to its carboxyl end, also called the N-terminus and the C-terminus. Reversing those labels changes which molecule you have described. ${ref('sequence', 'IUPAC and IUBMB peptide nomenclature.')}</p>
<figure style="margin:24px 0"><img src="${sequenceFigure.image}" alt="${sequenceFigure.alt}" width="${sequenceFigure.width}" height="${sequenceFigure.height}" style="display:block;max-width:100%;height:auto"><figcaption>Read each row from the amino end to the carboxyl end. The residue at the left gives the first part of the sequence name.</figcaption></figure>
<h2 id="read-a-label">What can you learn from a sample label?</h2>
<p>Suppose two records both say “dipeptide, 5 mg.” That tells you the stated quantity and the number of residues. It leaves the sequence open. A record naming Gly–Ala resolves that question. A lot identifier then lets a reader check which prepared sample the report describes. If both records list the same molecular mass, the Gly–Ala example shows why that single number cannot distinguish every sequence.</p>
<p>When comparing two records, transcribe the sequence as written, including any stated terminal modification. Record quantity and batch identifier in separate fields. To interpret a percentage or match a report to a labelled vial, continue with the guides to <a href="${hub}/purity-identity-and-assay">purity, identity and assay</a> and <a href="${hub}/batch-numbers-and-lot-labels">batch numbers and lot labels</a>.</p>`
  },
  {
    route: hub + '/measurement-uncertainty-and-detection-limits',
    title: 'Measurement Uncertainty, Detection Limits and Quantification',
    description: 'Read uncertainty statements, limits of detection and quantification, and “not detected” qualifiers without turning an analytical limit into a claim of zero.',
    summary: 'Understand what a ± statement or a below-limit result can and cannot establish.',
    published: '2026-12-09', modified: '2026-12-09',
    sources: ['uncertainty', 'expanded', 'detection', 'quantification', 'workingInterval'],
    body: `
<p class="guide-lead">A laboratory result has a scope as well as a number. An uncertainty statement describes the result’s uncertainty; a detection limit concerns detection by a stated procedure; a quantification limit concerns measurement that meets defined requirements. Read each with its unit and method.</p>
<h2 id="uncertainty">What a ± statement needs to tell you</h2>
<p>Standard uncertainty is expressed on a standard-deviation scale. A combined standard uncertainty brings relevant contributions together. Expanded uncertainty is calculated from the combined standard uncertainty using a stated coverage factor, <i>U</i> = <i>k</i> × <i>u</i><sub>c</sub>. The meaning of the interval depends on the method and assumptions; the ± symbol alone does not specify a confidence level. ${ref('uncertainty', 'Source: NIST TN 1297, combined standard uncertainty.')} ${ref('expanded', 'Source: NIST TN 1297, expanded uncertainty.')}</p>
<div class="guide-note"><h3>A hypothetical reporting example</h3><p>A report states 10.0 mg with expanded uncertainty 0.4 mg and coverage factor <i>k</i> = 2. The displayed interval is 9.6–10.4 mg, and 0.4 mg is 4% of 10.0 mg. Record the issuer’s stated coverage interpretation rather than supplying one from the arithmetic. This example is not a PURE test result or a specification decision.</p></div>
<h2 id="limits">Detection and quantification answer different questions</h2>
<div class="guide-table"><table><caption>Reading analytical limits in context</caption><thead><tr><th scope="col">Term</th><th scope="col">Question it addresses</th><th scope="col">What to record</th></tr></thead><tbody>
<tr><th scope="row">Limit of detection (LOD)</th><td>At what level can this procedure distinguish the analyte with the stated confidence?</td><td>The analyte, method, unit, limit and conditions.</td></tr>
<tr><th scope="row">Limit of quantification (LOQ)</th><td>Which boundary meets the procedure’s stated requirements for quantitative measurement?</td><td>The lower or upper limit and the criterion used.</td></tr>
<tr><th scope="row">Working interval</th><td>Over what range are results supported with acceptable uncertainty under defined conditions?</td><td>Both boundaries and the applicable sample basis.</td></tr>
</tbody></table></div>
<p>IUPAC distinguishes detection from quantification and defines a working interval bounded by quantification limits. A lower quantification limit and a detection limit need not be the same value. ${ref('detection', 'Source: IUPAC limit of detection.')} ${ref('quantification', 'Source: IUPAC limit of quantification.')} ${ref('workingInterval', 'Source: IUPAC working interval.')}</p>
<h2 id="not-detected">“Not detected” is not a numerical zero</h2>
<p>Keep the qualifier used by the laboratory. A hypothetical report reading “not detected; LOD 0.2 µg/mL” does not provide a measured zero. If a signal is detected below the lower quantification limit, its numerical amount may not satisfy the method’s quantitative requirements. “Not tested,” “not detected” and “below quantification” therefore belong in separate entries.</p>
<h2 id="review">Four checks before comparing results</h2>
<ol><li>Confirm that both results concern the same analyte and sample basis.</li><li>Preserve all units, qualifiers and dilution factors as reported.</li><li>Ask whether an uncertainty is standard or expanded and whether a coverage factor is stated.</li><li>Ask the issuer for missing limits or interpretation; do not reconstruct them from the number of printed decimal places.</li></ol>
<p>Use the <a href="/downloads/research/coa-review-worksheet.html">COA review worksheet</a> to save those fields. The <a href="/research-tools/unit-conversion">unit conversion tool</a> changes units; it does not estimate measurement uncertainty or fill in an absent analytical result. Return to <a href="${hub}/purity-identity-and-assay">purity, identity and assay</a> to check which property was measured.</p>`
  },
  {
    route: hub + '/reading-research-studies',
    title: 'How to Read a Research Study and Keep Its Evidence in Scope',
    description: 'Identify the study model, material, comparator and measured endpoint, then separate a paper’s observations from claims about a retail material or a different setting.',
    summary: 'Follow a claim back to the methods, measured endpoint and limits of the original paper.',
    published: '2026-12-09', modified: '2026-12-09',
    sources: ['researchMethods', 'researchResults', 'researchBias'],
    body: `
<p class="guide-lead">A paper can support a precise scientific observation without supporting every claim attached to the compound’s name. Read the question, material, model and measured endpoint before interpreting a headline. Keep a study’s findings separate from the identity and analytical records of a retail sample.</p>
<h2 id="research-type">Start with the type of research</h2>
<p>The methods section should explain the study design, what or who was studied, the measurements and steps taken to limit bias. Basic research, translational work, studies involving people and evidence reviews address different questions. A review brings existing studies together; it is not a new experiment on a supplier’s material. ${ref('researchMethods', 'Source: NIH NCCIH, methods and research types.')}</p>
<div class="guide-table"><table><caption>A reading note to complete from the original paper</caption><thead><tr><th scope="col">Field</th><th scope="col">Write down</th></tr></thead><tbody>
<tr><th scope="row">Material</th><td>The exact compound, sequence or formulation identified in the methods, with its source when stated.</td></tr>
<tr><th scope="row">Model</th><td>The receptor assay, cell system, organism, population or set of studies actually examined.</td></tr>
<tr><th scope="row">Comparison</th><td>The control or comparator used, including an explicit note if no comparable group exists.</td></tr>
<tr><th scope="row">Endpoint</th><td>The named measurement, its unit and the time at which it was recorded.</td></tr>
<tr><th scope="row">Result</th><td>The numerical observation with its reported variability or interval, rather than only a favourable adjective.</td></tr>
<tr><th scope="row">Limit</th><td>A constraint the authors identify and any question the experiment did not test.</td></tr>
</tbody></table></div>
<h2 id="endpoint">Do not exchange one endpoint for another</h2>
<p>In a hypothetical receptor experiment, a measured signal changes relative to a control. A faithful note would describe that signal in that model. It would not replace the endpoint with “improved health,” infer an appropriate personal use, or claim that a product listing reproduces the studied material. Those are additional questions requiring different evidence.</p>
<p>When a paper uses a familiar abbreviation or a trade name, check the methods for the actual molecular identity. The <a href="${hub}/what-are-peptides">peptide sequence guide</a> explains why closely related descriptions may still refer to different molecules.</p>
<h2 id="strength">Read design and result together</h2>
<p>Look for the study’s controls, allocation process and blinding where relevant. These features address different sources of bias, so record what the authors actually did rather than assuming that a familiar study label guarantees every safeguard. ${ref('researchBias', 'Source: NIH NCCIH, minimizing bias.')}</p>
<p>Inspect the size and direction of the observed difference, its uncertainty and the comparisons reported. Statistical significance alone does not state the practical importance of a result. Also note funding and declared interests, and compare the result with other work; a single paper rarely settles a broad question. ${ref('researchResults', 'Source: NIH NCCIH, interpreting results.')}</p>
<h2 id="source-chain">Keep a short claim-to-source record</h2>
<ol><li>Save the article title, DOI or original URL, publication date and any correction notice.</li><li>Locate the relevant methods passage and result table or figure.</li><li>Write the claim in your own words while preserving the model and endpoint.</li><li>List the extension the paper does not establish, such as a different formulation, sample or setting.</li></ol>
<p>A paper’s experimental material and a current retail lot have separate record histories. Use the <a href="${hub}/report-traceability">traceability guide</a> and <a href="${hub}/reading-a-coa">COA reading guide</a> for the latter. Literature reading does not substitute for a matching sample identifier, an assay or an omitted test.</p>`
  },
  {
    route: hub + '/checking-lab-concentration-units',
    title: 'How to Check Laboratory Concentration Units',
    description: 'Check a lab concentration record with a worked sodium chloride example, six unit conversions and a short review checklist. No sample preparation instructions.',
    summary: 'Audit an ordinary salt measurement with six conversions, a worked molarity example and a record checklist.',
    published: '2026-12-18', modified: '2026-12-18',
    sources: ['amountConcentration','sodiumChloride','siPrefixes'],
    faq: [
      ['What does molarity measure?', 'It measures amount of substance per volume of final solution, commonly in mol/L.'],
      ['Is the amount of solvent added the final volume?', 'Not necessarily. Use the measured or recorded total solution volume, not the amount of solvent added.'],
      ['Does the same number in mg/mL and g/L represent the same concentration?', 'Yes. Both numerator and denominator change by the same factor of 1,000. The unit notation changes, but the mass concentration does not.'],
      ['Can you convert mass concentration to molarity without a molar mass?', 'Not from mass concentration alone. Use the molar mass for the exact chemical form and mass basis recorded.'],
      ['Do all calculator digits represent measurement accuracy?', 'No. Displayed digits are arithmetic. The input measurements and their uncertainty determine how much precision the record supports.'],
    ],
    body: `
<p class="guide-lead">Check a concentration record by identifying what it measures, converting mass and final solution volume to compatible units, and keeping the original numbers. For molarity, divide the amount in moles by final solution volume in liters. The ordinary sodium chloride example below shows how the same record can be written in several units.</p>
<h2 id="choose-quantity">Which quantity is on the record?</h2>
<p>Mass concentration divides mass by solution volume. Molar concentration divides amount of substance by solution volume. The same sample can have both descriptions, but the numbers are not interchangeable. Use the documented molar mass for the exact chemical form when converting between them. See the ${ref('amountConcentration','IUPAC amount-concentration definition')}.</p>
<h2 id="worked-record">How do the numbers work for sodium chloride?</h2>
<p>A hypothetical classroom record lists 0.58443 g of sodium chloride and 100.0 mL of final solution. The ${ref('sodiumChloride','NIST entry for sodium chloride')} gives a molar mass of 58.443 g/mol. The recorded mass corresponds to 0.01000 mol. Dividing by 0.1000 L gives 0.1000 mol/L, or 100.0 mmol/L. This is a record audit, not a preparation instruction.</p>
<ol><li>Keep the original mass, 0.58443 g, and final volume, 100.0 mL.</li><li>Convert the volume to 0.1000 L. Do not use the amount of solvent added in place of final volume.</li><li>Calculate amount: <code>0.58443 g ÷ 58.443 g/mol = 0.01000 mol</code> at the reporting precision shown.</li><li>Calculate amount concentration: <code>0.01000 mol ÷ 0.1000 L = 0.1000 mol/L</code>.</li></ol>
<h2 id="six-unit-checks">Which unit conversions preserve the original quantity?</h2>
<p>Write the unit beside every number, then apply the same scale factor to both sides of the equality. Milligrams convert to grams by dividing by 1,000; milliliters convert to liters the same way. For ratios, track both units: grams per liter and milligrams per milliliter have equal numerical values. Use ${ref('siPrefixes','NIST’s SI prefixes')} to check the powers of ten.</p>
<div class="guide-table"><table><caption>Six unit checks for the same hypothetical record</caption><thead><tr><th scope="col">Quantity</th><th scope="col">Original expression</th><th scope="col">Equivalent expression</th></tr></thead><tbody>
<tr><th scope="row">Mass</th><td>584.43 mg</td><td>0.58443 g</td></tr>
<tr><th scope="row">Final solution volume</th><td>100.0 mL</td><td>0.1000 L</td></tr>
<tr><th scope="row">Molar mass</th><td>58.443 g/mol</td><td>58.443 mg/mmol</td></tr>
<tr><th scope="row">Amount concentration</th><td>0.1000 mol/L</td><td>100.0 mmol/L</td></tr>
<tr><th scope="row">Amount concentration</th><td>100.0 mmol/L</td><td>1.000 × 10<sup>5</sup> µmol/L</td></tr>
<tr><th scope="row">Mass concentration, rounded</th><td>5.844 g/L</td><td>5.844 mg/mL</td></tr>
</tbody></table></div>
<h2 id="record-checklist">What should another reader be able to verify?</h2>
<p>Keep the material identity, chemical form, original measurements, units and calculation with the result. Separate the reported precision from instrument uncertainty; extra digits from the arithmetic are not additional evidence. When reviewing a stored sample, keep any documented storage conditions with its record rather than inferring them from a concentration calculation.</p>
<ul><li>Record the measurement basis: mass concentration or amount concentration.</li><li>Preserve the original mass and final volume, including their units.</li><li>Cite the exact chemical form and molar-mass source.</li><li>Record how you rounded the result and what remains unknown.</li></ul>
<p>Keep a separate <a href="/research-documentation/storage-records-for-research-peptides">storage and receiving record</a> for labeling, timestamps and documented conditions.</p>
`
  },
];

// Give each guide a useful path to the records or service it explains. These
// links describe where to check information, not a claim about a product lot.
const practicalLinks = {
  'checking-lab-concentration-units': '<p>Check the arithmetic in the <a href="/research-tools/molar-concentration">molar concentration calculator</a> or confirm an individual mass or volume conversion with the <a href="/research-tools/unit-conversion">laboratory unit converter</a>.</p>',
  'measurement-uncertainty-and-detection-limits': '<p>When reading <a href="/coas">PURE testing records</a>, preserve the laboratory’s result, qualifier and stated limits. If an uncertainty, detection limit or quantitative assay is absent, record it as unreported.</p>',
  'reading-research-studies': '<p>Use literature references to understand the named model and endpoint, and use <a href="/coas">PURE testing records</a> for the separate question of what an available analytical report establishes. A published study does not verify a retail lot.</p>',
  'reading-a-coa': '<p>To apply this checklist, open <a href="/coas">PURE testing records</a> and follow the original report link. Compare the sample identifier, stated strength and reported methods before treating a record as evidence for a particular lot.</p>',
  'purity-identity-and-assay': '<p>Use the property names and units shown in <a href="/coas">PURE testing records and their original reports</a> when comparing results. A field that is absent from a report remains unreported.</p>',
  'report-traceability': '<p>For a PURE order, start with the <a href="/coas">testing records</a> and ask which report matches the lot assigned to the order. Include the compound, stated strength and documentation you need when you <a href="/contact">contact PURE</a>.</p>',
  'batch-numbers-and-lot-labels': '<p>Compare the identifiers on a received vial with the relevant <a href="/coas">PURE testing record</a>. Ask for the assigned lot and available report before shipment.</p>',
  'supplier-checklist': '<p>Apply the same questions to PURE: check the <a href="/shop">catalogue</a>, review the <a href="/coas">available testing records</a>, and read the <a href="/shipping-policy">shipping terms</a>.</p>',
  'research-use-only-and-who-can-order': '<p>The <a href="/shop">PURE research catalogue</a> lists materials and stated quantities. Use the <a href="/coas">testing records</a> to examine the available analytical documents separately from the research-use statement.</p>',
  'what-are-peptides': '<p>In the <a href="/research-tools/peptide-molecular-weight">peptide molecular weight calculator</a>, compare GA with AG. They have the same calculated mass because they contain the same residues. A mass value alone cannot determine their order.</p><p>In the <a href="/shop">PURE research catalogue</a>, compare the material name and stated vial quantity as separate fields. The <a href="/coas">testing records</a> provide a route to available analytical reports, where sample identifiers and measurement methods can be checked.</p>'
};
const comparisons = makeCompoundComparisons(hub, ref);
const catalog = require('./catalog.json');
const categories = {
  'checking-lab-concentration-units': 'analytical',
  'reading-a-coa': 'records', 'report-traceability': 'records', 'batch-numbers-and-lot-labels': 'records', 'supplier-checklist': 'records',
  'purity-identity-and-assay': 'analytical', 'measurement-uncertainty-and-detection-limits': 'analytical',
  'research-use-only-and-who-can-order': 'fundamentals', 'what-are-peptides': 'fundamentals', 'reading-research-studies': 'fundamentals'
};
const guides = [...readingGuides, ...comparisons].map(guide => {
  const slug = guide.route.slice(hub.length + 1);
  const products = guide.productIds?.map(id => {
    const product = catalog.find(item => item.id === id);
    if (!product) throw new Error('Guide references an unknown product: ' + id);
    return `<a href="/product/${id}">${product.name}</a>`;
  });
  const next = products?.length
    ? `<p>For PURE’s current listings, see ${products.join(' and ')}. Check each listing’s stated composition and quantity against the <a href="/coas">available testing records</a>; the studies discussed above do not verify a retail lot.</p>`
    : practicalLinks[slug];
  if (!next) throw new Error('Missing practical destination for guide: ' + guide.route);
  const practicalRevision = ['what-are-peptides', 'purity-identity-and-assay', 'report-traceability', 'reading-a-coa', 'research-use-only-and-who-can-order', 'supplier-checklist'].includes(slug) ? '2026-12-10' : '2026-12-09';
  const modified = guide.modified > practicalRevision ? guide.modified : practicalRevision;
  return {...guide, category: categories[slug] || 'comparisons', modified, body: guide.body + '\n<section class="guide-practical" aria-labelledby="guide-practical-title"><h2 id="guide-practical-title">Use this guide with PURE records</h2>' + next + '</section>'};
});

const collection = {
  route: hub,
  title: 'Peptide Research Resources & Laboratory Tools',
  description: 'Explore evidence and COA reading guides, laboratory calculators, a scientific glossary and practical worksheets for reviewing analytical records and suppliers.',
  modified: '2026-12-16',
  sources: [],
  body: `<p class="guide-lead">Understand what a laboratory document says, which question a measurement answers, and where the evidence stops. These guides focus on reading analytical records and following their sources.</p>
<h2 id="reading-order">Start with the question in front of you</h2>
<p>If you have a certificate open, begin with its identifiers and test table. If two percentages appear to disagree, check what each measures. If a report cannot be matched to a sample, settle that record question before drawing a conclusion from its results.</p>
<div class="guide-cards">${readingGuides.map((guide, index) => `<section><span class="guide-kicker">GUIDE ${index + 1}</span><h3><a href="${guide.route}">${guide.title}</a></h3><p>${guide.summary}</p></section>`).join('')}</div>
<h2 id="compound-comparisons">Compound comparisons</h2>
<div class="guide-cards">${comparisons.map(guide => `<section><h3><a href="${guide.route}">${guide.title}</a></h3><p>${guide.summary}</p></section>`).join('')}</div>
<h2 id="using-guides">Use the sources alongside the guide</h2>
<p>Each article names its primary references and separates explanatory examples from actual laboratory records. The references have their own scopes: terminology, instrument software, reference materials or a particular regulatory context. Follow the original source when you need that context.</p>
<p>A useful reading note preserves the sample identifier, the reported result and its unit, the method, and any unresolved question. Avoid replacing a qualified result with a broader claim. An absent test remains absent; a document with a similar material name is not automatically the missing record.</p>
<p>Continue to the <a href="/shop">research catalogue</a> for material names and stated quantities, or <a href="/coas">Testing</a> for available report records.</p>
<h2 id="scope">Scope and editorial approach</h2>
<p>Published by PURE as general scientific literacy resources. These articles do not assess individual materials or recommend products, treatment, dosing or human use. References to standards or agencies do not assert that PURE, a laboratory or a material holds an accreditation or regulatory approval.</p>
<p>These resources were prepared with AI assistance and checked against the linked primary sources. PURE is the organizational publisher. No independent scientific or clinical review is claimed.</p>
<p>The publication date appears on each new article. The updated date changes when its content changes. To report an error in a guide, email <a href="mailto:support@getpurelabs.com?subject=Documentation%20correction">support@getpurelabs.com</a> with the page title and the source supporting the correction.</p>`
};

module.exports = {collection, guides, sources, documentationPages: [collection, ...guides]};
