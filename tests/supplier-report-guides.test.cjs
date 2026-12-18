'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {site} = require('../config/site.ts');
const {guides, collection} = require('../lib/research-guides.cjs');
const {renderDocumentationPage} = require('../scripts/research-guides-build.cjs');
const {transformResources} = require('../redesign/integration/resources.cjs');
const {selectReports} = require('../supplier-coas.js');
const {reports} = require('../data/supplier-coas.json');

// Reproduce the published review without folding later additions into the cohort.
const snapshot = reports.filter(row => row.scope === 'supplier_reference' && row.reviewed_at <= '2026-12-16');

function guideDocument(t, slug) {
  const route = collection.route + '/' + slug;
  const guide = guides.find(item => item.route === route);
  const native = new JSDOM(renderDocumentationPage(guide, site));
  const page = new JSDOM('<main id="view"></main>');
  t.after(() => {native.window.close(); page.window.close();});
  const document = page.window.document;
  transformResources({document, route, nativeDocument: native.window.document, root: path.resolve(__dirname, '..')});
  const revised = slug === 'report-traceability' ? '2026-12-17' : '2026-12-16';
  assert.equal(guide.modified, revised);
  assert.equal(document.querySelector('.guide-meta time:last-of-type').dateTime, revised);
  return document;
}

test('the public lot comparison can be reproduced from the supplier library', t => {
  const doc = guideDocument(t, 'report-traceability');
  const section = doc.getElementById('repeated-lot-codes');
  assert.ok(section && !section.closest('[hidden]'));
  const groups = new Map();
  const usable = snapshot.filter(row => !/^(?:NA\b|not provided\b|not stated\b)/i.test(row.lot));
  for (const row of usable) {
    if (!groups.has(row.lot)) groups.set(row.lot, []);
    groups.get(row.lot).push(row);
  }
  const repeated = [...groups].filter(([, rows]) => rows.length > 1);
  const expected = repeated.map(([code, rows]) => [code, rows.length, new Set(rows.map(row => row.product_id)).size].map(String));
  const actual = [...doc.querySelectorAll('#repeated-lot-codes + p + .guide-table tbody tr')]
    .map(tr => [...tr.cells].map(cell => cell.textContent));
  assert.deepEqual(actual.sort(), expected.sort());
  const total = new Set(snapshot.map(row => row.report_id)).size;
  const shared = repeated.flatMap(([, rows]) => rows).length;
  assert.equal(total, snapshot.length);
  assert.deepEqual([total, shared, usable.length-shared, total-usable.length], [87, 34, 40, 13]);
  assert.match(section.nextElementSibling.textContent, /87 supplier reports, 34 records.*40 had.*13 gave/);
});

test('the guide’s three literal queries return 15, 2, and 1 sample records', t => {
  const doc = guideDocument(t, 'report-traceability');
  const queries = [...doc.querySelectorAll('#narrow-a-coa-search + p + ol strong')].map(node => node.textContent);
  const results = queries.map(query => selectReports(snapshot, {query}));
  assert.deepEqual(results.map(rows => rows.length), [15, 2, 1]);
  assert.equal(results[2][0].report_id, '0305.OPT.260729-R1');
  for (const row of results[1]) {
    assert.equal(row.inventory_lot_linked, false);
    assert.ok(doc.body.textContent.includes(row.report_id + ' names ' + row.sample_name));
  }
  assert.match(doc.body.textContent, /Neither record links the sample to a PURE shipment/);
});

test('the worksheet example keeps a missing supplier lot separate from the laboratory sample ID', t => {
  const doc = guideDocument(t, 'batch-numbers-and-lot-labels');
  const table = doc.querySelector('#sample-id-without-lot + p + .guide-table table');
  assert.ok(table && !table.closest('[hidden]'));
  const [report, sample, lot] = [...table.querySelectorAll('td')].map(cell => cell.textContent);
  const rows = selectReports(snapshot, {query: report});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lot, 'Not stated; laboratory sample ' + sample);
  assert.equal(rows[0].inventory_lot_linked, false);
  assert.match(lot, /^Unknown/);
  for (const ext of ['html', 'csv']) assert.ok(doc.querySelector('a[href="/downloads/research/coa-review-worksheet.' + ext + '"]'));
});

test('the download reproduces the visible findings and links to each supplier record', t => {
  const fs = require('node:fs');
  const data = require('../scripts/report-data.cjs');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-index-'));
  t.after(() => fs.rmSync(out,{recursive:true,force:true}));
  const doc = guideDocument(t,'report-traceability');
  doc.head.innerHTML='<link rel="canonical" href="'+site.origin+data.page+'">';
  for (let i=0; i<2; i++) data.publish(doc,out);
  assert.equal(doc.querySelectorAll('#lot-index-download').length,1);
  assert.equal(doc.querySelectorAll('#lot-index-data').length,1);
  assert.equal(doc.querySelectorAll('#lot-pairs').length, 1);
  const pairs = doc.querySelector('#lot-pairs');
  assert.match(pairs.textContent, /228 pairs of reports.*225 pairs.*different catalogue products/);
  const examples = [...pairs.querySelectorAll('a')].map(a => {
    const report = snapshot.find(r => r.report_id === a.textContent);
    assert.equal(a.getAttribute('href'), '/coas#report-' + report.id);
    return report;
  });
  assert.equal(examples.length, 2);
  assert.equal(examples[0].lot, examples[1].lot);
  assert.ok(pairs.textContent.includes(examples[0].lot));
  assert.notEqual(examples[0].product_id, examples[1].product_id);
  const dataset = JSON.parse(doc.querySelector('#lot-index-data').textContent);
  assert.equal(dataset['@type'],'Dataset');
  assert.equal(dataset.datePublished, '2026-12-16');
  assert.equal(dataset.version, '2026-12-16');
  assert.match(doc.querySelector('.guide-table caption').textContent, /December 16, 2026/);
  assert.equal(dataset.distribution.contentUrl, site.origin+doc.querySelector('#lot-index-download a').href);
  assert.ok(doc.querySelector(new URL(dataset.url).hash));
  const csv = fs.readFileSync(path.join(out,data.file),'utf8');
  const lines = csv.trimEnd().split('\r\n').slice(1);
  assert.equal(lines.length,87);
  for (const [i,r] of snapshot.entries()) {
    const fields = lines[i].slice(1,-1).split('","');
    assert.equal(fields.length,7);
    assert.equal(fields[0],r.report_id);
    assert.equal(fields[1],r.product_id);
    assert.equal(new URL(fields[5]).searchParams.get('q'),r.report_id);
    assert.equal(fields[6],dataset.url);
    assert.equal(fields[4],!fields[2]?'unavailable':snapshot.filter(x=>x.lot===fields[2]).length>1?'repeated':'unique');
  }
  assert.equal(dataset.distribution.contentSize,Buffer.byteLength(csv)+' bytes');
});
