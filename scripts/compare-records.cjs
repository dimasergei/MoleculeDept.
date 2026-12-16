'use strict';

const {reports} = require('../data/supplier-coas.json');
const {site} = require('../config/site.ts');
const url = site.origin + '/research-documentation/bpc-157-vs-tb-500';
const revised = '2026-12-16';
const examples = ['0327.OPT.260729-R1', '0320.OPT.260729-R1', '#149043', '#148941'];

function enhance(doc) {
  const lead = doc.querySelector('main .guide-body .guide-lead');
  if (!lead || doc.querySelector('link[rel="canonical"]')?.href !== url)
    throw Error('Expected the BPC-157 and TB-500 comparison guide');
  if (doc.getElementById('sample-reports')) return;

  const section = doc.createElement('section');
  section.setAttribute('aria-labelledby', 'sample-reports');
  section.innerHTML = `<h2 id="sample-reports">Does a BPC-157 or TB-500 certificate cover a blend?</h2>
<p>No. A certificate of analysis (COA) for one peptide covers the sample named in that report. Even if both individual reports show the same lot code, they cannot establish that a laboratory tested the blend. Look for a report that names the combined sample and check which components the laboratory measured.</p>
<div class="guide-table" tabindex="0" role="region" aria-label="Supplier report comparison"><table>
<caption>Four supplier records grouped by the lot text on the report</caption>
<thead><tr><th scope="col">Sample as labelled</th><th scope="col">Lot</th><th scope="col">Report ID</th></tr></thead>
<tbody></tbody></table></div>
<h3>Can the lot code distinguish BPC-157 from TB-500?</h3>
<p>For KIZN072426, both Optiq Health Labs reports carry the same code. The sample names distinguish the peptides. Each report ID identifies a different document.</p>
<h3>Which report names both components?</h3>
<p>For #031826, Janoshik Analytical report #149043 names BPC-157 alone. Report #148941 names the combined BPC/TB-500 sample. The two amounts in its name are label information. Check the results table for any measured amounts.</p>
<p>These four reports describe submitted samples. None establishes a match to a PURE shipment. <a href="/research-documentation/report-traceability#repeated-lot-codes">Compare repeated lot codes across 87 supplier reports</a> or <a href="/downloads/research/coa-review-worksheet.html">record the sample, lot and result in the COA worksheet</a>.</p>`;
  const body = section.querySelector('tbody');
  const citations = [];
  for (const id of examples) {
    const report = reports.find(r => r.report_id === id && r.scope === 'supplier_reference');
    if (!report || report.inventory_lot_linked !== false) throw Error('Review comparison source ' + id);
    const row = body.insertRow();
    const header = doc.createElement('th');
    header.scope = 'row';
    header.textContent = report.sample_name;
    row.append(header);
    row.insertCell().textContent = report.lot;
    const link = doc.createElement('a');
    link.href = '/coas?q=' + encodeURIComponent(id);
    link.textContent = id;
    row.insertCell().append(link);
    citations.push(site.origin + link.getAttribute('href'));
  }
  lead.after(section);
  const toc = doc.querySelector('main .guide-toc ul');
  if (toc) {
    const item = doc.createElement('li');
    item.innerHTML = '<a href="#sample-reports">Individual and blend reports</a>';
    toc.prepend(item);
  }

  const updated = doc.querySelector('main .guide-meta time:last-of-type');
  if (updated && updated.dateTime < revised) {
    updated.dateTime = revised;
    updated.textContent = 'December 16, 2026';
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const graph = JSON.parse(script.textContent);
    const nodes = Array.isArray(graph) ? graph : graph['@graph'] || [graph];
    const article = nodes.find(node => node['@type'] === 'Article' && node.url === url);
    if (!article) continue;
    article.citation = [...new Set([...(article.citation || []), ...citations])];
    if (!article.dateModified || article.dateModified < revised) article.dateModified = revised;
    script.textContent = JSON.stringify(graph).replaceAll('<','\\u003c');
  }
}

module.exports = {enhance};
