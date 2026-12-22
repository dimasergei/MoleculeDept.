'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {collection, guides, sources} = require('../lib/research-guides.cjs');
const {glossary, glossarySources, terms, worksheets} = require('../lib/research-glossary.cjs');
const {researchFaqs, researchFaqSources} = require('../lib/research-faq.cjs');

const root = path.join(__dirname, '..');
const originalSlugs = ['reading-a-coa', 'purity-identity-and-assay', 'report-traceability', 'batch-numbers-and-lot-labels', 'supplier-checklist', 'research-use-only-and-who-can-order', 'what-are-peptides', 'bpc-157-vs-tb-500', 'glow-vs-klow', 'tirzepatide-vs-retatrutide'];
const pages = new Map([...guides, glossary].map(page => [page.route, page]));
const toolRoutes = new Set(['peptide-molecular-weight', 'unit-conversion', 'mass-concentration', 'molar-concentration', 'dilution'].map(slug => '/research-tools/' + slug));

function assertDestination(href) {
  const url = new URL(href, 'https://getpurelabs.com');
  if (url.origin !== 'https://getpurelabs.com') return;
  if (url.pathname.startsWith('/downloads/research/')) {
    assert.ok(fs.existsSync(path.join(root, url.pathname)), 'download exists: ' + href);
  } else if (pages.has(url.pathname)) {
    if (url.hash) {
      const dom = new JSDOM(pages.get(url.pathname).body);
      assert.ok(dom.window.document.getElementById(url.hash.slice(1)), 'linked section exists: ' + href);
      dom.window.close();
    }
  } else assert.ok(toolRoutes.has(url.pathname), 'known guide, tool or download: ' + href);
}

test('existing guide destinations survive and new guides have distinct scopes', () => {
  for (const slug of originalSlugs) assert.ok(pages.has(collection.route + '/' + slug), slug);
  const additions = guides.filter(page => !originalSlugs.includes(page.route.split('/').at(-1)));
  assert.equal(additions.length, 2);
  assert.ok(additions.some(page => page.route.endsWith('/measurement-uncertainty-and-detection-limits')));
  assert.ok(additions.some(page => page.route.endsWith('/reading-research-studies')));
  for (const page of guides) assert.ok(['fundamentals', 'analytical', 'records', 'comparisons'].includes(page.category));
});

test('guide source declarations have inline references and primary source records', () => {
  for (const page of guides) {
    const dom = new JSDOM(page.body);
    for (const id of page.sources) {
      assert.ok(sources[id]?.title && sources[id]?.url, page.route + ': source exists ' + id);
      assert.ok(dom.window.document.querySelector('a[href="#source-' + id + '"]'), page.route + ': source is used ' + id);
      assert.equal(new URL(sources[id].url).protocol, 'https:');
    }
    for (const link of dom.window.document.querySelectorAll('a[href^="/research-"],a[href^="/downloads/research/"]')) assertDestination(link.getAttribute('href'));
    dom.window.close();
  }
});

test('glossary terms are reachable, source-backed and linked to practical explanations', () => {
  assert.ok(terms.length >= 20 && terms.length <= 30);
  assert.equal(new Set(terms.map(term => term.slug)).size, terms.length);
  const dom = new JSDOM(glossary.body);
  assert.equal(dom.window.document.querySelectorAll('script,form,iframe').length, 0);
  for (const term of terms) {
    assert.equal(dom.window.document.getElementById(term.slug)?.textContent, term.term);
    assert.ok(term.definition.trim() && term.context.trim() && term.related.length && term.sources.length);
    for (const id of term.sources) {
      assert.ok(glossarySources[id]?.url);
      assert.ok(dom.window.document.querySelector('a[href="#source-' + id + '"]'));
    }
    for (const destination of term.related) assertDestination(destination.href);
  }
  assert.match(dom.window.document.body.textContent, /AI assistance and source checking/);
  assert.match(dom.window.document.body.textContent, /no independent scientific or clinical review is claimed/i);
  dom.window.close();
});

test('educational FAQs cite their declared sources and link to functioning evidence paths', () => {
  assert.ok(researchFaqs.length >= 6 && researchFaqs.length <= 8);
  assert.equal(new Set(researchFaqs.map(item => item.id)).size, researchFaqs.length);
  for (const item of researchFaqs) {
    const dom = new JSDOM(item.answer);
    assert.ok(item.question.endsWith('?'));
    for (const id of item.sources) {
      assert.ok(researchFaqSources[id]?.url);
      assert.ok([...dom.window.document.querySelectorAll('a[href]')].some(link => link.href === researchFaqSources[id].url), item.id + ': cited source ' + id);
    }
    for (const destination of item.related) assertDestination(destination.href);
    dom.window.close();
  }
});

test('review worksheets are accessible blank records with evidence and unknown fields', () => {
  for (const worksheet of worksheets) {
    const html = fs.readFileSync(path.join(root, worksheet.html), 'utf8');
    const csv = fs.readFileSync(path.join(root, worksheet.csv), 'utf8');
    const dom = new JSDOM(html);
    const doc = dom.window.document;
    assert.equal(doc.documentElement.lang, 'en-CA');
    assert.equal(doc.querySelectorAll('h1').length, 1);
    assert.equal(doc.querySelectorAll('script,form,iframe').length, 0);
    assert.ok([...doc.querySelectorAll('table')].every(table => table.querySelector('caption') && table.querySelector('th[scope="col"]') && table.querySelector('th[scope="row"]')));
    assert.ok([...doc.querySelectorAll('td.blank')].every(cell => cell.textContent === ''));
    assert.match(doc.body.textContent, /documented.+claimed.+unknown.+conflicting/s);
    assert.match(doc.body.textContent, /does not certify a supplier/);
    assert.match(csv.split(/\r?\n/)[0], /source|evidence_location/);
    assert.match(csv, /unknown/);
    assert.match(csv, /lot/);
    dom.window.close();
  }
});

test('the handoff example can be reproduced and both worksheet formats are linked', t => {
  const page = pages.get(collection.route + '/report-traceability');
  const sheet = worksheets.find(w => w.id === 'record-handoff');
  const dom = new JSDOM(page.body);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const counts = [...doc.querySelectorAll('#repeated-lot-codes + p + div tbody tr td:first-of-type')];
  const numerator = counts.reduce((n, td) => n + Number(td.textContent), 0);
  assert.equal(numerator, 34);
  const percentages = [...doc.querySelectorAll('#reproduce-the-count + p + div tbody tr td:last-of-type')];
  assert.deepEqual(percentages.map(td => td.textContent),
    [87, 87 - 13].map(d => (100 * numerator / d).toFixed(1) + '%'));
  assert.ok(doc.getElementById('research-record-handoff'));
  for (const url of [sheet.html, sheet.csv]) assert.ok(doc.querySelector('a[href="' + url + '"]'));
  const csv = fs.readFileSync(path.join(root, sheet.csv), 'utf8').trim().split(/\r?\n/);
  assert.equal(csv.length, 19);
  assert.ok(csv.every(row => row.split(',').length === 6));
  assert.equal(page.modified, '2026-12-22');
  assert.ok(collection.modified >= page.modified);
});
