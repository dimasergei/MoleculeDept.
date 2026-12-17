'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {JSDOM} = require('jsdom');
const {site} = require('../config/site.ts');
const {reports} = require('../data/supplier-coas.json');
const {linkArchive, linksFile} = require('../scripts/report-data.cjs');

test('supplier permalinks are filter-independent, point to rendered rows and cite only published sources', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-reports-'));
  const base = site.origin + '/coas';
  const rows = reports.filter(r => r.scope === 'supplier_reference');
  const dom = new JSDOM('<link rel="canonical" href="' + base + '"><main><div id="report-results"><table></table></div></main>', {url:base + '?q=other'});
  t.after(() => {
    dom.window.close();
    fs.rmSync(out, {recursive:true, force:true});
  });
  const doc = dom.window.document;
  for (const report of rows) {
    const body = doc.querySelector('table').createTBody();
    body.id = 'report-' + report.id;
    body.dataset.pureReport = report.id;
    const tr = body.insertRow();
    const id = tr.insertCell();
    id.dataset.label = 'Report ID';
    id.textContent = report.report_id;
    const source = doc.createElement('a');
    source.href = report.document_type === 'images' ? report.source_library_url : report.document_url;
    tr.insertCell().append(source);
  }
  linkArchive(doc, out);
  linkArchive(doc, out);
  const json = JSON.parse(fs.readFileSync(path.join(out, linksFile), 'utf8'));
  assert.match(json.scope, /None is linked to PURE inventory or a fulfilled order/);
  assert.equal(json.records.length, rows.length);
  assert.equal(new Set(json.records.map(r => r.archive_url)).size, rows.length);
  assert.equal(doc.querySelectorAll('#report-links-download').length, 1);
  for (const item of json.records) {
    const row = doc.getElementById(new URL(item.archive_url).hash.slice(1));
    assert.equal(item.archive_url, base + '#' + row.id);
    assert.equal(row.querySelector('td a').href, item.archive_url);
    assert.equal(row.querySelector('td a').textContent, item.report_id);
    assert.equal(row.querySelector('td:last-child a').href, item.source_url);
    assert.equal(item.inventory_lot_linked, false);
    assert.equal(item.scope, 'supplier_reference');
    assert.deepEqual(Object.keys(item).sort(), ['archive_url', 'inventory_lot_linked', 'report_id', 'scope', 'source_url']);
  }
  doc.querySelector('tbody td:last-child a').href = 'https://example.com/unrelated';
  assert.throws(() => linkArchive(doc, out), /Check published report link/);
  doc.querySelector('tbody').remove();
  assert.throws(() => linkArchive(doc, out), /Check public supplier reference/);
});
