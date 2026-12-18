'use strict';

const pdf='/downloads/research/supplier-verification-rubric.pdf';
const checks=[
  [
    "Original report",
    "Open the issuer’s original report for the material. Save the document or direct issuer link, not a cropped image or a badge."
  ],
  [
    "Issuer and report date",
    "Identify the issuing lab, report number, and issue date. Verify that the issuer recognises the report number using its published contact or verification page."
  ],
  [
    "Sample identity",
    "Check that the report explicitly names the material and form. A trade name alone is not enough to match a sample description."
  ],
  [
    "Batch or sample identifier",
    "Copy the identifier exactly. If the report names a sample rather than a batch, note the extra evidence needed to link the two."
  ],
  [
    "Lot assigned to this order",
    "Match the assigned lot in writing to the report’s lot or documented sample cross-reference. A general report library is not an assignment."
  ],
  [
    "Methods for each result",
    "Record the method named for each reported property. Do not assume identity and purity were measured by the same procedure."
  ],
  [
    "Units and basis",
    "Write down the units and denominator. Peak-area percentage and mass fraction describe different quantities."
  ],
  [
    "Reported scope and limits",
    "Record what was measured, any stated uncertainty or limits, and which properties the report does not address."
  ],
  [
    "Current revision",
    "Verify the revision date or version and how corrections are issued. Save the version relied on so it can be checked later."
  ],
  [
    "Dispatch and destination terms",
    "Record the actual dispatch location and written terms for the destination. Leave charges or delivery windows unknown when not documented."
  ],
  [
    "Packing and records on receipt",
    "Check which identifiers appear on the label and packing record. Compare them against the saved order and report before accepting a lot match."
  ],
  [
    "Discrepancy process",
    "Confirm who answers a missing, mismatched, or superseded report and how corrections are documented. Keep unresolved issues as explicit exceptions."
  ]
];
const grades=['0: no evidence or conflicting evidence','1: supplier assertion only','2: document supplied but incomplete or not independently matched','3: documented and verified against an original record'];
const bands=[['0–12','Substantial evidence gaps'],['13–24','Partial documentation'],['25–36','More complete documentation']];
const title='Peptide supplier checklist: 12 things to verify';
const summary='Score each check from 0 to 3 for a maximum of 36. Save the exact document, evidence date, and open questions behind each score. The total describes the completeness of the evidence, not product quality, suitability, safety, or authorization. A missing lot match remains unresolved at any score.';

function renderRubric({print=false}={}){
  return `<h2 id="12-check-supplier-rubric">${title}</h2>
<p>${summary}</p>
<p><strong>Scoring:</strong> ${grades.join('; ')}.</p>
${print?'':'<p><a href="'+pdf+'">Download the printable 12-check scorecard (PDF)</a>.</p>'}
<table><caption>Supplier evidence scorecard (maximum 36 points)</caption>
<thead><tr><th scope="col">Check</th><th scope="col">Evidence to record</th><th scope="col">Score (0–3)</th></tr></thead>
<tbody>${checks.map(([name, detail], i)=>'<tr><th scope="row">'+(i+1)+'. '+name+'</th><td>'+detail+'</td><td>&nbsp;</td></tr>').join('')}</tbody></table>
<p><strong>Total:</strong> ____ / 36</p>
<p><strong>Score bands:</strong> ${bands.map(([range,label])=>range+': '+label).join('; ')}.</p>`;
}

module.exports={pdf,checks,grades,bands,title,summary,renderRubric};
