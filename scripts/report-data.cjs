'use strict';
// One versioned extract of the public supplier references. No stock, supplier
// prices, customer data or assumptions about batch identity enter this file.
const fs = require('node:fs');
const path = require('node:path');
const {site} = require('../config/site.ts');
const {reports} = require('../data/supplier-coas.json');
const review = '2026-12-16';
const page = '/research-documentation/report-traceability';
const file = '/downloads/research/supplier-lot-index-' + review + '.csv';
const linksFile = '/downloads/research/supplier-report-links.json';
const title = 'Lot codes in 87 supplier certificates of analysis';
const identifier = site.origin + page + '#repeated-lot-codes';
const snapshot = reports.filter(r => r.scope === 'supplier_reference' && r.reviewed_at <= review);
const lot = row => /^(?:NA\b|not provided\b|not stated\b)/i.test(row.lot) ? '' : row.lot;

function checkSource(row, report) {
  const fields = new Map([...row.querySelectorAll('.report-metadata div')].map(field =>
    [field.querySelector('dt')?.textContent.trim(), field.querySelector('dd')?.textContent.trim()]));
  const expected = {'Report ID': report.report_id, 'Printed lot': report.lot, 'Laboratory': report.lab_name,
    'Report client': report.report_client, 'Certificate publisher': report.publisher,
    'Supplier source': report.supplier, 'Date issued': report.report_date || 'Not stated'};
  for (const [key, value] of Object.entries(expected)) {
    if (!value || fields.get(key) !== value)
      throw Error('Check published ' + key + ' for ' + report.id);
  }
  const source = row.querySelector('tr:first-child a[href^="https://"]')?.getAttribute('href');
  const original = report.document_type === 'images' ? report.source_library_url : report.document_url;
  const actions = [...row.querySelectorAll('.report-actions a[href^="https://"]')].map(a => a.getAttribute('href'));
  const references = [report.source_library_url, report.verification_url].filter(Boolean);
  if (!source || source !== original || actions.length !== references.length ||
      references.some(url => !actions.includes(url)))
    throw Error('Check published report link ' + report.id);
  return source;
}

// The dated CSV remains immutable. Build the current reference list from the
// public archive, never by serializing the supplier's entire stored record.
function linkArchive(doc, out) {
  const base = site.origin + '/coas';
  const archive = doc.getElementById('report-results');
  if (!archive || doc.querySelector('link[rel="canonical"]')?.href !== base)
    throw Error('Missing public report archive');
  const records = [];
  const seen = new Set();
  const reportIds = new Set();
  for (const report of reports.filter(r => r.scope === 'supplier_reference')) {
    const id = 'report-' + report.id;
    const row = doc.getElementById(id);
    const cell = row?.querySelector('td[data-label="Report ID"]');
    if (!row || !archive.contains(row) || row.dataset.pureReport !== report.id ||
        !/^report-[a-z0-9-]+$/.test(id) || seen.has(id) ||
        cell?.textContent.trim() !== report.report_id || reportIds.has(report.report_id) ||
        report.inventory_lot_linked !== false)
      throw Error('Check public supplier reference ' + id);
    seen.add(id);
    reportIds.add(report.report_id);
    const source = checkSource(row, report);
    // Reuse the existing fragment handler, including keyboard focus. A full
    // path drops active search filters when someone copies the report link.
    const link = doc.createElement('a');
    link.href = '/coas#' + id;
    link.textContent = report.report_id;
    cell.replaceChildren(link);
    records.push({
      report_id: report.report_id, archive_url: base + '#' + id,
      source_url: source, scope: 'supplier_reference', inventory_lot_linked: false
    });
  }
  if (!records.length || records.length !== archive.querySelectorAll('[data-pure-report]').length)
    throw Error('Unexpected supplier archive size');
  const scope = 'These supplier reports describe submitted samples. None is linked to PURE inventory or a fulfilled order. A repeated lot code does not establish a shared production batch.';
  const destination = path.join(out, linksFile);
  fs.mkdirSync(path.dirname(destination), {recursive:true});
  fs.writeFileSync(destination, JSON.stringify({scope, records}, null, 2) + '\n');
  doc.getElementById('report-links-download')?.remove();
  const note = doc.createElement('p');
  note.id = 'report-links-download';
  const link = doc.createElement('a');
  link.href = linksFile;
  link.textContent = 'Download report links (JSON)';
  note.append('Copy the link on a report ID to share that row. ', link);
  archive.before(note);
}

function createIndex() {
  const rows = snapshot;
  const counts = new Map();
  for (const r of rows) {
    const key = lot(r);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  // Fail on data drift instead of silently changing a dated observation.
  if (rows.length !== 87 || new Set(rows.map(r => r.report_id)).size !== rows.length ||
      rows.filter(r => !lot(r)).length !== 13 || rows.filter(r => counts.get(lot(r)) > 1).length !== 34)
    throw Error('Review the report index before changing its published cohort.');
  const table = [['report_id','product_id','lot_text','reports_with_same_text','classification','source_record','analysis']];
  for (const r of rows) {
    const code = lot(r);
    const count = counts.get(code);
    table.push([r.report_id,r.product_id,code,count || '',!code ? 'unavailable' : count > 1 ? 'repeated' : 'unique',
      site.origin + '/coas?q=' + encodeURIComponent(r.report_id), identifier]);
  }
  const quote = v => {
    if (/^\s*[=+@-]/.test(String(v))) throw Error('Unsafe cell in supplier index');
    return '"' + String(v).replaceAll('"','""') + '"';
  };
  return table.map(r => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

function compareReports(doc, table) {
  // Count each unordered pair once. Never match blanks or sample-only labels.
  let pairs = 0, different = 0, example;
  for (const [i, first] of snapshot.entries()) {
    if (!lot(first)) continue;
    for (const second of snapshot.slice(i + 1)) {
      if (lot(first) !== lot(second)) continue;
      pairs++;
      if (first.product_id !== second.product_id) {
        different++;
        example ||= [first, second];
      }
    }
  }
  if (!example) throw Error('Missing cross-product lot example');
  const links = example.map(report => {
    const link = doc.createElement('a');
    link.href = '/coas#report-' + report.id;
    link.textContent = report.report_id;
    return link;
  });
  doc.getElementById('lot-pairs')?.remove();
  const note = doc.createElement('p');
  note.id = 'lot-pairs';
  note.append('Matching on lot text alone gives ' + pairs + ' pairs of reports. In ' + different +
    ' pairs the reports name different catalogue products. We counted each pair once and excluded missing codes. Compare ',
    links[0], ' and ', links[1], '. Both show ' + lot(example[0]) + '. Check the report ID, client and sample name on each original.');
  table.after(note);
}

function publish(doc, out) {
  const section = doc.querySelector('main #repeated-lot-codes');
  if (!section || doc.querySelector('link[rel="canonical"]')?.href !== site.origin + page)
    throw Error('Missing public traceability analysis');
  const csv = createIndex();
  const destination = path.join(out,file);
  fs.mkdirSync(path.dirname(destination), {recursive:true});
  fs.writeFileSync(destination,csv);
  const table = section.nextElementSibling.nextElementSibling;
  if (!table.querySelector('table')) throw Error('Missing public lot comparison table');
  doc.getElementById('lot-index-download')?.remove();
  const note = doc.createElement('p');
  note.id = 'lot-index-download';
  const download = doc.createElement('a');
  download.href = file;
  download.textContent = 'Download the 87 report records (CSV)';
  note.append(download, '. Each row links back to the supplier archive. Filter the classification column to count repeated, unique or unavailable lot codes. A blank lot means the report did not give a usable code.');
  const links = doc.createElement('a');
  links.href = linksFile;
  links.textContent = 'Current supplier report links (JSON)';
  note.append(' ', links, ' include direct links to the archive rows and their published sources. These supplier samples are not matched to PURE inventory or fulfilled orders.');
  table.after(note);
  compareReports(doc, table);
  const data = {
    '@context':'https://schema.org', '@type':'Dataset', '@id':site.origin + page + '#lot-index',
    name:title, url:identifier, datePublished:review, version:review, inLanguage:'en',
    description:'PURE reviewed 87 supplier reports. Of those, 34 shared a lot code with another record, 40 had unique codes and 13 had no usable code. Identical text does not establish a shared production batch or a match to an order.',
    creator:{'@type':'Organization','@id':site.origin + '/#organization',name:'PURE Labs',url:site.origin+'/'},
    isBasedOn:site.origin + '/coas', isPartOf:site.origin+page,
    measurementTechnique:'Exact comparison of recorded lot text by distinct report ID',
    variableMeasured:['Lot text','Reports with the same text','Classification'],
    distribution:{'@type':'DataDownload',contentUrl:site.origin + file,encodingFormat:'text/csv',contentSize:Buffer.byteLength(csv) + ' bytes'}
  };
  const script = doc.getElementById('lot-index-data') || doc.createElement('script');
  script.id='lot-index-data';
  script.type='application/ld+json';
  script.textContent=JSON.stringify(data).replaceAll('<','\\u003c');
  doc.head.append(script);
}
module.exports = {publish, createIndex, page, file, linkArchive, linksFile};
