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
const title = 'Lot codes in 87 supplier certificates of analysis';
const identifier = site.origin + page + '#repeated-lot-codes';

function createIndex() {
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
  const quote = v => {
    if (/^\s*[=+@-]/.test(String(v))) throw Error('Unsafe cell in supplier index');
    return '"' + String(v).replaceAll('"','""') + '"';
  };
  return table.map(r => r.map(quote).join(',')).join('\r\n') + '\r\n';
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
  table.after(note);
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
module.exports = {publish, createIndex, page, file};
