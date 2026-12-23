'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {productSearchName, searchNames} = require('../lib/product-search-name.cjs');
const {JSDOM} = require('jsdom');
const catalog = require('../lib/catalog.json');
const {compoundNotes, productSources, catalogOnlyIds} = require('../lib/product-research-notes.cjs');
const {productIntro, productTitle} = require('../lib/product-static-content.cjs');
const byId = new Map(catalog.map(product => [product.id, product]));

test('every live material has specific reference notes and usable source records', () => {
  assert.deepEqual(Object.keys(compoundNotes).sort(), [...byId.keys()].sort());
  for (const [id, note] of Object.entries(compoundNotes)) {
    for (const field of ['identity', 'research', 'sourcing']) {
      assert.ok(typeof note[field] === 'string' && note[field].trim(), id + ' has ' + field);
    }
    assert.ok(Array.isArray(note.sources), id + ' explicitly declares its source scope');
    if (!catalogOnlyIds.includes(id)) assert.ok(note.sources.length, id + ' scientific notes have a source');
    for (const key of note.sources) {
      const source = productSources[key];
      assert.ok(source?.title, id + ' resolves source ' + key);
      const url = new URL(source.url);
      assert.equal(url.protocol, 'https:', source.url);
      assert.ok(!url.username && !url.password, source.url);
      if (url.hostname === 'pubmed.ncbi.nlm.nih.gov') assert.match(url.pathname, /^\/\d+\/$/);
    }
    assert.equal(new Set(note.related).size, note.related.length, id + ' has no duplicate relationships');
    for (const related of note.related) assert.ok(related !== id && byId.has(related), id + ' has a real related material');
  }
  assert.equal(new Set(Object.values(compoundNotes).map(note => note.identity)).size, catalog.length);
});

test('known formulation gaps stay explicit rather than inheriting a different material specification', () => {
  assert.match(compoundNotes.glow.identity, /does not identify every component/);
  assert.match(compoundNotes.klow.identity, /does not identify every component/);
  assert.match(compoundNotes['cjc-ipamorelin'].research, /does not specify.*DAC status/);
  assert.match(compoundNotes['b-12'].identity, /does not specify the cobalamin form/);
  assert.match(compoundNotes.adamax.identity, /does not provide an unambiguous structural record/);
  assert.match(compoundNotes['cjc-1295-no-dac'].identity, /should not be transferred to a No DAC listing/);
  assert.match(compoundNotes['tb-500'].identity, /seven-residue fragment.*43 residues/);
  assert.match(compoundNotes['5-amino-1mq'].identity, /not a peptide chain/);
  assert.match(compoundNotes.nad.identity, /coenzyme rather than a peptide/);
  for (const id of ['bac-3', 'bac-10']) {
    assert.equal(compoundNotes[id].sources.length, 0);
    assert.doesNotMatch(compoundNotes[id].identity, /bacteriostatic|benzyl alcohol|sterile/i);
    assert.match(compoundNotes[id].identity, id === 'bac-3' ? /3 mL/ : /10 mL/);
  }
});

test('all material pages render their references and descriptive related-link labels', () => {
  for (const product of catalog) {
    const dom = new JSDOM(productIntro(product));
    try {
      const doc = dom.window.document;
      const note = compoundNotes[product.id];
      assert.ok(doc.body.textContent.includes(note.identity), product.id + ' renders its identity');
      assert.ok(doc.body.textContent.includes(note.sourcing), product.id + ' renders its documentation distinction');
      for (const key of note.sources) {
        const source = productSources[key];
        const link = [...doc.querySelectorAll('a')].find(anchor => anchor.href === source.url);
        assert.equal(link?.textContent, source.title, product.id + ' renders source ' + key);
      }
      const heading = [...doc.querySelectorAll('h2')].find(node => node.textContent === 'Related materials');
      const links = [...heading.nextElementSibling.querySelectorAll('a')];
      assert.equal(links.length, note.related.length);
      for (const link of links) {
        const id = decodeURIComponent(link.getAttribute('href').split('/').pop());
        const related = byId.get(id);
        assert.ok(related, product.id + ' related destination exists');
        const expected = related.category === 'supplies' ? related.name + ' ' + related.variants[0].size : related.name;
        assert.equal(link.textContent, expected);
      }
    } finally {
      dom.window.close();
    }
  }
});

test('renderer excludes accidental unknown, self and duplicate related destinations', () => {
  const note = compoundNotes['bpc-157'];
  const original = note.related;
  let dom;
  try {
    note.related = ['bpc-157', 'missing-material', 'tb-500', 'tb-500'];
    dom = new JSDOM(productIntro(byId.get('bpc-157')));
    const heading = [...dom.window.document.querySelectorAll('h2')].find(node => node.textContent === 'Related materials');
    const links = [...heading.nextElementSibling.querySelectorAll('a')];
    assert.equal(links.length, 1);
    assert.equal(links[0].getAttribute('href'), '/product/tb-500');
    assert.equal(links[0].textContent, 'TB-500');
  } finally {
    note.related = original;
    dom?.window.close();
  }
});

test('titles remain unique, concise and faithful to actual listed units', () => {
  const titles = catalog.map(product => productTitle(product));
  assert.equal(new Set(titles).size, catalog.length);
  for (const [index, product] of catalog.entries()) {
    const title = titles[index];
    assert.ok(title.startsWith(product.category === 'supplies' ? product.name : productSearchName(product)), title);
    assert.ok(title.endsWith(' | PURE'));
    assert.ok(title.length <= 65, title);
    for (const amount of title.match(/\d+(?: mg(?:\/\d+ mg)?| mL)/g) || []) {
      assert.ok(product.variants.some(variant => variant.size.replaceAll(' ', '') === amount.replaceAll(' ', '')), title + ' uses listed units');
    }
  }
  assert.match(productTitle(byId.get('bpc-157')), /5 mg & 10 mg/);
  // Search names spell out the components and abbreviations in the catalog label.
  assert.match(productTitle(byId.get('cjc-ipamorelin')), /^CJC-1295 & Ipamorelin Peptide Blend/);
  assert.match(productTitle(byId.get('tesa-ipa')), /^Tesamorelin & Ipamorelin Peptide Blend/);
  assert.match(productTitle(byId.get('bpc-tb-500')), /BPC-157 & TB-500/);
  for (const id of ['nad', '5-amino-1mq', 'b-12']) assert.doesNotMatch(productTitle(byId.get(id)), /peptide/i);
  for (const product of catalog.filter(item => item.category !== 'supplies' && !searchNames[item.id])) {
    assert.ok(productTitle(product).startsWith(product.name + ' Peptide for Research'));
  }
  assert.match(productTitle(byId.get('ghk-cu')), /50 mg & 100 mg/);
  assert.doesNotMatch(productTitle(byId.get('tirzepatide')), /10 mg/);
  assert.notEqual(productTitle(byId.get('bac-3')), productTitle(byId.get('bac-10')));
});
