'use strict';

const {reports} = require('../data/supplier-coas.json');
const {site} = require('../config/site.ts');
const revised = '2026-12-16';

function addQuestion(doc, slug, id, question, text, reportId) {
  const url = site.origin + '/research-documentation/' + slug;
  if (doc.querySelector('link[rel="canonical"]')?.href !== url) throw Error('Unexpected guide for ' + slug);
  if (doc.getElementById(id)) return;
  const report = reports.find(r => r.report_id === reportId);
  if (!report || report.scope !== 'supplier_reference' || report.inventory_lot_linked !== false) {
    throw Error('Recheck supplier example ' + reportId);
  }
  const section = doc.createElement('section');
  section.id = id;
  section.className = 'pr-section-heading';
  section.tabIndex = -1;
  section.innerHTML = '<h2></h2>' + text;
  section.querySelector('h2').textContent = question;
  const link = section.querySelector('a[data-report]');
  link.href = '/coas?q=' + encodeURIComponent(reportId);
  link.textContent = report.sample_name + ' report' + (reportId.startsWith('#') ? ' ' + reportId : '');
  section.querySelector('[data-lot]').textContent = report.lot;
  const date = section.querySelector('time');
  date.dateTime = report.report_date;
  date.textContent = report.report_date;
  doc.querySelector('main article.ed-article').append(section);
  const entry = doc.createElement('a');
  entry.href = '#' + id;
  entry.textContent = question;
  doc.querySelector('main .ed-toc').append(entry);

  // Preserve the original publication and any separately dated review.
  const updated = doc.createElement('time');
  updated.dateTime = revised;
  updated.textContent = 'December 16, 2026';
  doc.querySelector('main .guide-meta').append(' · Updated ', updated);
  const source = doc.querySelector('#pure-search-schema');
  const data = JSON.parse(source.textContent);
  const article = data['@graph'].find(node => node['@type'] === 'Article' && node.url === url);
  if (!article.dateModified || article.dateModified < revised) article.dateModified = revised;
  article.citation = [...new Set([...(article.citation || []), site.origin + link.getAttribute('href')])];
  source.textContent = JSON.stringify(data).replaceAll('<', '\\u003c');
}

function storage(doc) {
  addQuestion(doc, 'storage-records-for-research-peptides', 'report-date-and-expiry',
    'Does the date on a peptide COA tell me when the material expires?',
    `<p>No. A report date identifies when the laboratory issued its record. An expiry or retest date needs its own explicit entry tied to the material and lot. A certificate of analysis (COA) date alone cannot establish shelf life.</p>
<p>For example, PURE’s supplier archive lists the <a data-report></a> with the report date <time></time> and lot <span data-lot></span>. The lot starts with eight digits that look like a date. Without the issuer’s coding key, those digits establish neither a manufacturing date nor an expiry date.</p>
<p>In a receipt record, keep the printed lot intact. If the report date and lot are the only entries available, mark the expiry date as unknown. <a href="/research-documentation/report-traceability">See how to distinguish a lot code from a report identifier</a>.</p>`,
    'coa_fb7e65927de34fe85000883b06ed79ba');
}

function sds(doc) {
  addQuestion(doc, 'coa-vs-sds', 'blend-records',
    'Can a COA replace the safety data sheet for a peptide blend?',
    `<p>No. A safety data sheet (SDS) describes hazards for the specified product. A certificate of analysis (COA) reports the tests on the named sample. An SDS for one component alone cannot establish the hazard classification of the blend.</p>
<p>Consider the <a data-report></a>, dated <time></time>, for lot <span data-lot></span> in PURE’s supplier archive. The record covers identity and amount but excludes purity. A reviewer can record which tests appear on the certificate and leave purity unconfirmed. The report does not link this sample to a PURE shipment.</p>
<p><a href="/research-documentation/bpc-157-vs-tb-500">Compare BPC-157, TB-500 and blend reports</a> or <a href="/downloads/research/coa-review-worksheet.html">record the scope of a certificate in the COA worksheet</a>.</p>`,
    '#148941');
}

module.exports = {storage, sds};
