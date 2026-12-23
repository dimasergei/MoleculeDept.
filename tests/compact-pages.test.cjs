'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {pages, compact} = require('../scripts/compact-pages.cjs');

const line = n => 'M' + n + ' 0' + 'L1 1'.repeat(40) + 'Z';
const source = '<svg xmlns="http://www.w3.org/2000/svg"><defs>' + [0, 1, 2, 3].map(n => '<path id="ink' + n + '" d="' + line(n) + '"/>').join('') + '</defs></svg>';
const url = '/assets/series/a-catalog-ink.svg#ink';
const icon = '<svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="4" width="7" height="16"></rect></svg>';
const page = '<!doctype html><html><head><title>T</title></head><body>' +
  '<svg width="0" height="0"><defs><path id="Mark" d="M0 0"></path><path id="Shared" d="M1 1"></path><path id="Unused" d="M2 2"></path></defs></svg>' +
  '<svg viewBox="0 0 9 9"><use href="#Mark"></use></svg>' +
  '<svg viewBox="0 0 9 9"><g class="print"><title>30 mg</title><path fill="white" d="' + line(7) + '"></path><path fill="url(#Mark)" d="' + line(8) + '"></path></g></svg>' +
  '<svg class="arc" viewBox="0 0 440 384" aria-hidden="true" data-catalog-ink="" color="#111" fill="currentColor">' +
  '<use stroke="currentColor" href="' + url + '0"></use><use href="' + url + '1"></use>' +
  '<use data-printed-size="1" data-printed-value="1" href="' + url + '2"></use><use data-printed-size="2" data-printed-value="2" display="none" href="' + url + '3"></use></svg>' +
  icon.repeat(3) + '</body></html>';

function run(file) {
  const saved = new Map();
  const [{html}] = compact([{file, html:page}], {code:'use("#Shared")', read:() => source,
    save:(name, content) => { saved.set('/x/' + name, content); return '/x/' + name; }});
  const shape = href => {
    const [name, id] = href.split('#');
    return new JSDOM(saved.get(name), {contentType:'image/svg+xml'}).window.document.getElementById(id);
  };
  return {doc:new JSDOM(html).window.document, shape};
}

test('artwork moves to the sprite with its paint and printed name intact', () => {
  const {doc, shape} = run('series/caps.html');
  const print = doc.querySelector('.print');
  assert.equal(print.querySelector('title').textContent, '30 mg');
  assert.equal(print.querySelector('use').getAttribute('fill'), 'white');
  assert.equal(shape(print.querySelector('use').getAttribute('href')).getAttribute('d'), line(7));
  assert.equal(print.querySelector('path').getAttribute('d'), line(8), 'Gradients stay with the page that defines them');
  const [fixed, first, second] = doc.querySelectorAll('[data-catalog-ink] use');
  assert.deepEqual([...shape(fixed.getAttribute('href')).children].map(p => [p.getAttribute('stroke'), p.getAttribute('d')]),
    [['currentColor', line(0)], [null, line(1)]]);
  assert.equal(shape(first.getAttribute('href')).getAttribute('d'), line(2));
  assert.equal(second.dataset.printedSize, '2', 'The size control keeps every amount');
  assert.equal(shape(second.getAttribute('href')).getAttribute('d'), line(3));
});

test('pages without a size control keep only the visible amount', () => {
  const {doc, shape} = run('gifts.html');
  const uses = doc.querySelectorAll('[data-catalog-ink] use');
  assert.equal(uses.length, 1);
  assert.deepEqual([...shape(uses[0].getAttribute('href')).children].map(p => p.getAttribute('d')), [line(0), line(1), line(2)]);
});

test('repeated icons share one drawing and unused definitions are dropped', () => {
  const {doc} = run('series/caps.html');
  const icons = [...doc.querySelectorAll('svg[width="20"]')];
  assert.equal(icons.length, 3);
  for (const svg of icons) {
    const symbol = doc.querySelector(svg.querySelector('use').getAttribute('href'));
    assert.equal(symbol.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(symbol.getAttribute('stroke-width'), '1.7');
    assert(symbol.querySelector('rect'));
  }
  assert(doc.getElementById('Mark') && doc.getElementById('Shared') && !doc.getElementById('Unused'));
});

test('only the picture-led storefront pages are compacted', () => {
  for (const file of ['index.html', 'gifts.html', 'journal.html', 'series/shop.html', 'product/kpv-capsules.html']) assert(pages.test(file), file);
  for (const file of ['admin.html', 'coas.html', 'product/vip.html', 'account/index.html', 'gift-cards.html']) assert(!pages.test(file), file);
});
