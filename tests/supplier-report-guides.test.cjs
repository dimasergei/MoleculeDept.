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
  const edited = slug === 'report-traceability' ? '2026-12-22' : '2026-12-16';
  assert.equal(guide.modified, edited);
  assert.ok(document.querySelector('time[datetime="' + edited + '"]'));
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
  const dataset = JSON.parse(doc.querySelector('#lot-index-data').textContent);
  assert.equal(dataset['@type'],'Dataset');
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

test('final search publication refreshes the worksheets and three later report downloads exactly once', t => {
  const fs = require('node:fs');
  const data = require('../scripts/report-data.cjs');
  const {publicResourceIndex} = require('../redesign/integration/resource-discovery.cjs');
  const {publishResearchDownloads} = require('../scripts/publish-search.cjs');
  const {pages} = require('../redesign/release-manifest.json');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-downloads-'));
  t.after(() => fs.rmSync(out, {recursive:true, force:true}));
  const dir = path.join(out, 'downloads/research');
  fs.mkdirSync(dir, {recursive:true});
  for (const ext of ['html', 'csv']) {
    const file = 'record-handoff-worksheet.' + ext;
    fs.copyFileSync(path.join(__dirname, '../downloads/research', file), path.join(dir, file));
  }
  const render = () => publicResourceIndex(pages, site.origin, {
    hasDownload: file => fs.existsSync(path.join(dir, file)), supplierRubric:true
  }) + '\n## Public catalog data\n\nKeep these later edits.\n';
  const index = path.join(out, 'llms.txt');
  fs.writeFileSync(index, render());
  const read = () => fs.readFileSync(index, 'utf8');
  assert.doesNotMatch(read(), /supplier-lot-index/);
  const doc = guideDocument(t, 'report-traceability');
  doc.head.innerHTML = '<link rel="canonical" href="' + site.origin + data.page + '">';
  data.publish(doc, out);
  publishResearchDownloads(out);
  const complete = read();
  assert.equal(complete, render());
  assert.equal(complete.split('/lot-code-pair-audit.html)').length, 2);
  assert.match(complete, /225 of 228 pairs/);
  assert.equal(complete.match(/\/supplier-lot-index-2026-12-16\.(?:csv|ris|bib)\)/g).length, 3);
  assert.equal(complete.match(/\/record-handoff-worksheet\.(?:html|csv)\)/g).length, 2);
  publishResearchDownloads(out);
  assert.equal(read(), complete);
  const bib = path.join(out, data.file.replace(/csv$/, 'bib'));
  fs.unlinkSync(bib);
  fs.truncateSync(path.join(out, data.file.replace(/csv$/, 'ris')));
  publishResearchDownloads(out);
  assert.doesNotMatch(read(), /supplier-lot-index-2026-12-16\.(?:bib|ris)/);
  assert.match(read(), /supplier-lot-index-2026-12-16\.csv/);
});

test('the redesigned guide cites the dated dataset once and exports matching references', t => {
  const fs = require('node:fs');
  const data = require('../scripts/report-data.cjs');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-cite-'));
  t.after(() => fs.rmSync(out, {recursive:true, force:true}));
  const doc = guideDocument(t, 'report-traceability');
  doc.head.innerHTML = '<link rel="canonical" href="' + site.origin + data.page + '">';
  data.publish(doc, out);
  const dataset = JSON.parse(doc.getElementById('lot-index-data').textContent);
  const url = site.origin + data.page + '#repeated-lot-codes';
  assert.equal(dataset.url, url);
  assert.equal(dataset.sameAs, 'https://huggingface.co/datasets/dimasrgh/supplier-coa-lot-code-audit');
  const mirrors = [...doc.querySelectorAll('#lot-index-download a')].filter(a => a.href === dataset.sameAs);
  assert.equal(mirrors.length, 1);
  assert.match(mirrors[0].textContent, /Python count check/);
  assert.equal(dataset.creator.name, 'Pure Labs');
  assert.equal(dataset.creator['@id'], site.origin + '/#organization');
  assert.equal(dataset.name, 'Lot codes in 87 supplier certificates of analysis');
  assert.equal(dataset.datePublished, '2026-12-16');
  assert.equal(dataset.version, dataset.datePublished);
  const citation = doc.querySelector('main #lot-index-download + details#lot-index-citation');
  assert.ok(citation && !citation.open);
  assert.equal(citation.querySelector('summary').textContent, 'Cite this dataset');
  assert.equal(citation.querySelector('p').textContent,
    'Pure Labs (2026). ' + dataset.name + ' (Version 2026-12-16) [Data set]. ' + url);
  assert.equal(citation.querySelectorAll('script,button,form,[onclick]').length, 0);
  const links = [...citation.querySelectorAll('a[download]')];
  const files = ['csv', 'ris', 'bib'].map(ext => data.file.replace(/csv$/, ext));
  assert.deepEqual(links.map(a => a.getAttribute('href')), files.slice(1));
  assert.deepEqual(links.map(a => a.textContent), ['Download RIS', 'Download BibTeX']);
  const contents = () => files.map(file => fs.readFileSync(path.join(out, file), 'utf8'));
  const before = contents();
  const [, ris, bib] = before;
  assert.deepEqual(ris.trimEnd().split('\r\n'), [
    'TY  - DATA', 'AU  - Pure Labs,', 'TI  - ' + dataset.name, 'PY  - 2026',
    'DA  - 2026/12/16', 'ET  - 2026-12-16', 'UR  - ' + url, 'ER  -'
  ]);
  assert.match(bib, /^@misc\{PureLabsLotIndex20261216,/);
  for (const field of ['author = {{Pure Labs}}', 'title = {{' + dataset.name + '}}',
    'year = {2026}', 'date = {2026-12-16}', 'howpublished = {Data set}', 'note = {Version 2026-12-16}', 'url = {' + url + '}'])
    assert.ok(bib.includes(field), field);
  assert.doesNotMatch(bib + ris, /doi|2026-12-22|\/downloads\/|#lot-index/i);
  const original = doc.documentElement.outerHTML;
  data.publish(doc, out);
  assert.equal(doc.documentElement.outerHTML, original);
  assert.deepEqual(contents(), before);
  const branded = new JSDOM(require('../scripts/pure-brand.cjs').markup(original));
  t.after(() => branded.window.close());
  assert.equal(branded.window.document.getElementById('lot-index-citation').outerHTML, citation.outerHTML);
  assert.deepEqual(JSON.parse(branded.window.document.getElementById('lot-index-data').textContent).creator, dataset.creator);
  assert.deepEqual(fs.readdirSync(path.join(out, 'downloads/research')).sort(), [...files, 'lot-code-pair-audit.html'].map(f => path.basename(f)).sort());
  const other = guideDocument(t, 'batch-numbers-and-lot-labels');
  assert.equal(other.getElementById('lot-index-citation'), null);
  assert.throws(() => data.publish(other, out), /Missing public traceability analysis/);
});

test('feed identifies the supplier and AI assistance while retaining unique source links', t => {
  const fs = require('node:fs');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-feed-'));
  t.after(() => fs.rmSync(out, {recursive:true,force:true}));
  require('../scripts/research-guides-build.cjs').publishGuideFeed(out, site);
  const xml = fs.readFileSync(path.join(out, 'research-guides.xml'), 'utf8');
  const rss = new JSDOM(xml, {contentType:'application/xml'});
  t.after(() => rss.window.close());
  const doc = rss.window.document;
  assert.match(doc.querySelector('channel > description').textContent, /Pure Labs, a commercial research supplier.*AI assisted/);
  const urls = [...doc.querySelectorAll('item > link')].map(item => item.textContent);
  assert.equal(urls.length, guides.length);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.includes(site.origin+'/research-documentation/report-traceability'));
});
