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
const mirror = 'https://huggingface.co/datasets/dimasrgh/supplier-coa-lot-code-audit';
const title = 'Lot codes in 87 supplier certificates of analysis';
const identifier = site.origin + page + '#repeated-lot-codes';

// The dated CSV remains immutable. Build the current reference list from the
// public archive, never by serializing the supplier's entire stored record.
function linkArchive(doc, out) {
  const base = site.origin + '/coas';
  const archive = doc.getElementById('report-results');
  if (!archive || doc.querySelector('link[rel="canonical"]')?.href !== base)
    throw Error('Missing public report archive');
  const records = [];
  const seen = new Set();
  for (const report of reports.filter(r => r.scope === 'supplier_reference')) {
    const id = 'report-' + report.id;
    const row = doc.getElementById(id);
    const cell = row?.querySelector('td[data-label="Report ID"]');
    if (!row || !archive.contains(row) || row.dataset.pureReport !== report.id ||
        !/^report-[a-z0-9-]+$/.test(id) || seen.has(id) ||
        cell?.textContent.trim() !== report.report_id || report.inventory_lot_linked !== false)
      throw Error('Check public supplier reference ' + id);
    seen.add(id);
    // Reuse the existing fragment handler, including keyboard focus. A full
    // path drops active search filters when someone copies the report link.
    const link = doc.createElement('a');
    link.href = '/coas#' + id;
    link.textContent = report.report_id;
    cell.replaceChildren(link);
    const source = row.querySelector('tr:first-child a[href^="https://"]')?.getAttribute('href');
    if (![report.document_url, report.source_library_url].includes(source) || !source?.startsWith('https://'))
      throw Error('Check published report link ' + id);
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

function publicRows() {
  const rows = reports.filter(r => r.scope === 'supplier_reference' && r.reviewed_at <= review);
  const counts = new Map();
  const lot = row => /^(?:NA\b|not provided\b|not stated\b)/i.test(row.lot) ? '' : row.lot;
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
  return table;
}

function createIndex(table = publicRows()) {
  const quote = v => {
    if (/^\s*[=+@-]/.test(String(v))) throw Error('Unsafe cell in supplier index');
    return '"' + String(v).replaceAll('"','""') + '"';
  };
  return table.map(r => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

// Cite this fixed release, even when the surrounding guide or live archive changes.
function publishCitation(note, out, data) {
  const doc = note.ownerDocument;
  const author = data.creator.name;
  const year = data.datePublished.slice(0, 4);
  const ris = [
    'TY  - DATA', 'AU  - ' + author + ',', 'TI  - ' + data.name, 'PY  - ' + year,
    'DA  - ' + data.datePublished.replaceAll('-', '/'), 'ET  - ' + data.version,
    'UR  - ' + data.url, 'ER  - ', ''
  ].join('\r\n');
  const bib = `@misc{PureLabsLotIndex${data.version.replaceAll('-', '')},
  author = {{${author}}},
  title = {{${data.name}}},
  year = {${year}},
  date = {${data.datePublished}},
  howpublished = {Data set},
  note = {Version ${data.version}},
  url = {${data.url}}
}
`;
  doc.getElementById('lot-index-citation')?.remove();
  const citation = doc.createElement('details');
  citation.id = 'lot-index-citation';
  const summary = doc.createElement('summary');
  summary.textContent = 'Cite this dataset';
  const text = doc.createElement('p');
  text.style.cssText = 'overflow-wrap:anywhere; user-select:all';
  text.textContent = `${author} (${year}). ${data.name} (Version ${data.version}) [Data set]. ${data.url}`;
  citation.append(summary, text);
  for (const [ext, label, content] of [['ris', 'RIS', ris], ['bib', 'BibTeX', bib]]) {
    const asset = file.replace(/\.csv$/, '.' + ext);
    fs.writeFileSync(path.join(out, asset), content);
    const link = doc.createElement('a');
    link.href = asset;
    link.download = path.basename(asset);
    link.textContent = 'Download ' + label;
    if (ext === 'bib') citation.append(' · ');
    citation.append(link);
  }
  note.after(citation);
}

function publish(doc, out) {
  const section = doc.querySelector('main #repeated-lot-codes');
  if (!section || doc.querySelector('link[rel="canonical"]')?.href !== site.origin + page)
    throw Error('Missing public traceability analysis');
  const rows = publicRows();
  const csv = createIndex(rows);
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
  const reproduce = doc.createElement('a');
  reproduce.href = mirror;
  reproduce.textContent = 'View the records and Python count check on Hugging Face';
  note.append(' ', reproduce, '.');
  const {writeAudit, route} = require('./pair-audit.cjs');
  writeAudit(out, rows, file, site.origin);
  const activity = doc.createElement('a');
  activity.href = route;
  activity.textContent = 'Compare lot codes with and without product IDs';
  note.append(' ', activity, ' in a matching exercise with the same records.');
  table.after(note);
  const data = {
    '@context':'https://schema.org', '@type':'Dataset', '@id':site.origin + page + '#lot-index',
    name:title, url:identifier, sameAs:mirror, datePublished:review, version:review, inLanguage:'en',
    description:'PURE reviewed 87 supplier reports. Of those, 34 shared a lot code with another record, 40 had unique codes and 13 had no usable code. Identical text does not establish a shared production batch or a match to an order.',
    // Use the final display name here too. The brand pass only normalizes HTML.
    creator:{'@type':'Organization','@id':site.origin + '/#organization',name:'Pure Labs',url:site.origin+'/'},
    isBasedOn:site.origin + '/coas', isPartOf:site.origin+page,
    measurementTechnique:'Exact comparison of recorded lot text by distinct report ID',
    variableMeasured:['Lot text','Reports with the same text','Classification'],
    distribution:{'@type':'DataDownload',contentUrl:site.origin + file,encodingFormat:'text/csv',contentSize:Buffer.byteLength(csv) + ' bytes'}
  };
  publishCitation(note, out, data);
  const script = doc.getElementById('lot-index-data') || doc.createElement('script');
  script.id='lot-index-data';
  script.type='application/ld+json';
  script.textContent=JSON.stringify(data).replaceAll('<','\\u003c');
  doc.head.append(script);
}
module.exports = {publish, createIndex, page, file, linkArchive, linksFile};
