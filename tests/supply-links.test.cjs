'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { linkSupplies } = require('../scripts/publish-search.cjs');
const { products } = require('../nextzy-app/lib/products.ts');

test('the supplies directory links live accessories once without changing solution filters or prices', t => {
  const supplies = products.filter(p => p.group === 'Supplies');
  const tips = '/product/format-supplies-pen-tips-4mm-32g';
  const home = new JSDOM(`<section id="catalog">
    ${supplies.map(p => `<a href="/product/${p.id}">Image and price</a>`).join('')}
    <a href="/product/insulin-syringes">Duplicate</a>
    <a href="/product/bpc-157">Other category</a>
    <a href="/product/format-pens-example">Other format</a>
    <a href="${tips}">Pen Tips 4mm 32G</a>
  </section><a href="/product/format-supplies-footer">Footer</a>`);
  const page = new JSDOM(`<main>
    <div id="catalog-results"><a href="/product/bac-3">3 mL</a><a href="/product/bac-10">10 mL</a>
    <a href="/ca/product/bac-10">Canadian listing</a><button data-quick-add disabled>+</button></div>
    <p id="catalog-empty" hidden>No matches</p><nav aria-label="Related information"></nav></main>`);
  t.after(() => { home.window.close(); page.window.close(); });
  const doc = page.window.document;
  const grid = doc.querySelector('#catalog-results').outerHTML;
  const update = () => linkSupplies(doc, home.window.document, products);
  update();
  const rendered = page.serialize();
  update();
  assert.equal(page.serialize(), rendered);
  assert.equal(doc.querySelector('#catalog-results').outerHTML, grid);
  const nav = doc.querySelector('#catalog-empty + nav[data-supply-links]');
  const expected = supplies.filter(p => !['bac-3', 'bac-10'].includes(p.id)).map(p => ['/product/' + p.id, p.name]);
  expected.push([tips, 'Pen Tips 4mm 32G']);
  assert.deepEqual([...nav.querySelectorAll('a')].map(a => [a.getAttribute('href'), a.textContent]), expected);
  home.window.document.querySelector('a[href="' + tips + '"]').remove();
  update();
  assert.equal(doc.querySelector('a[href="' + tips + '"]'), null);
});
