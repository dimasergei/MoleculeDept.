'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {JSDOM} = require('jsdom');
const {site} = require('../config/site.ts');
const {safeUrl} = require('../supplier-coas.js');
const {transformCommerce} = require('../redesign/integration/commerce.cjs');
const {reports} = require('../data/supplier-coas.json');
const {linkArchive, linksFile} = require('../scripts/report-data.cjs');

test('supplier permalinks are filter-independent, point to rendered rows and cite only published sources', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-reports-'));
  const base = site.origin + '/coas';
  const rows = reports.filter(r => r.scope === 'supplier_reference');
  const dom = new JSDOM('<link rel="canonical" href="' + base + '"><main><div class="report-filters"><select id="report-lab"></select></div><p id="report-count"></p><div id="report-results"></div></main>', {url:base + '?q=other'});
  t.after(() => {
    dom.window.close();
    fs.rmSync(out, {recursive:true, force:true});
  });
  const doc = dom.window.document;
  transformCommerce({document: doc, route: '/coas', context: {catalog: [], byId: new Map(), reports: rows, safeUrl}});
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
    assert.equal(row.querySelector('td[data-label="Report ID"] a').href, item.archive_url);
    assert.equal(row.querySelector('td[data-label="Report ID"] a').textContent, item.report_id);
    assert.equal(row.querySelector('tr:first-child td:last-child a').href, item.source_url);
    assert.equal(item.inventory_lot_linked, false);
    assert.equal(item.scope, 'supplier_reference');
    assert.deepEqual(Object.keys(item).sort(), ['archive_url', 'inventory_lot_linked', 'report_id', 'scope', 'source_url']);
  }
  for (const term of doc.querySelector('tbody').querySelectorAll('.report-metadata dt')) {
    const field = term.nextElementSibling;
    const saved = field.textContent;
    field.textContent = 'Different record';
    assert.throws(() => linkArchive(doc, out), /Check published/);
    field.textContent = saved;
  }
  const verification = rows.find(row => row.verification_url);
  const link = doc.getElementById('report-' + verification.id).querySelector('a[href="' + verification.verification_url + '"]');
  link.href = 'https://example.com/unrelated';
  assert.throws(() => linkArchive(doc, out), /Check published report link/);
  link.href = verification.verification_url;
  // A generic supplier library cannot replace an available original PDF.
  doc.querySelector('tbody td:last-child a').href = rows[0].source_library_url;
  assert.throws(() => linkArchive(doc, out), /Check published report link/);
  doc.querySelector('tbody').remove();
  assert.throws(() => linkArchive(doc, out), /Check public supplier reference/);
});
