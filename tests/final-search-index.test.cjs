'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {JSDOM} = require('jsdom');
const {publish} = require('../scripts/publish-search-index.cjs');
const {products} = require('../nextzy-app/lib/products.ts');
const formats = require('../scripts/new-format-pages.cjs');

test('site search uses final products, one catalog shortcut and no regional duplicates', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-search-'));
  t.after(() => fs.rmSync(out, {recursive:true, force:true}));
  fs.mkdirSync(path.join(out, 'assets/pure-design'), {recursive:true});
  fs.mkdirSync(path.join(out, 'product'));
  const search = path.join(out, '__pure_design/pages/search/index.html');
  fs.mkdirSync(path.dirname(search), {recursive:true});
  fs.writeFileSync(search, '<form data-pure-full-search><input name="q"></form><p data-pure-full-count></p>' +
    '<ul data-pure-full-results></ul>');
  const file = path.join(out, 'assets/pure-design/search-index.json');
  const guide = {url:'/coas', title:'Reports', type:'Guide', description:'Supplier <reports> & guides', keywords:'lab'};
  fs.writeFileSync(file, JSON.stringify([guide, {url:'/'}, {url:'/shop'}, {url:'/product/retired'}]));
  const routes = ['/', guide.url, '/ca/product/bpc-157'];
  fs.writeFileSync(path.join(out, 'index.html'), '<meta name="description" content="Catalog"><h1>Research Peptides</h1>');
  for (const {id, name} of products) {
    routes.push('/product/' + id);
    fs.writeFileSync(path.join(out, 'product', id + '.html'),
      '<meta name="description" content="Product details"><h1>' + name + '</h1>');
  }
  const entries = routes.map(route => '<url><loc>https://getpurelabs.com' + route + '</loc></url>');
  fs.writeFileSync(path.join(out, 'sitemap.xml'),
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries.join('') + '</urlset>');
  formats.publish(out, products);
  publish(out);
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  const html = fs.readFileSync(search, 'utf8');
  publish(out);
  assert.equal(fs.readFileSync(search, 'utf8'), html);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), rows);
  assert.deepEqual(rows.find(row => row.url === guide.url), guide);
  const expected = fs.readdirSync(path.join(out, 'product')).map(file => '/product/' + path.parse(file).name);
  assert.deepEqual(rows.map(row => row.url).sort(), ['/', guide.url, ...expected].sort());

  const dom = new JSDOM(html, {url:'https://getpurelabs.com/search', runScripts:'outside-only'});
  t.after(() => dom.window.close());
  const {window} = dom;
  const list = window.document.querySelector('ul');
  const first = list.firstElementChild;
  const initial = list.innerHTML;
  assert.equal(window.document.querySelector('[data-pure-full-count]').textContent, '2 results');
  assert.equal(list.lastElementChild.querySelector('p').textContent, guide.description);
  let requests = 0;
  window.fetch = async url => {
    requests++;
    return {ok:url === '/assets/pure-design/search-index.json', json:async () => rows};
  };
  const navigation = fs.readFileSync(path.join(__dirname, '../redesign/client/navigation.js'), 'utf8');
  window.eval(navigation);
  const form = window.document.querySelector('form');
  async function results(query) {
    if (query !== undefined) {
      form.elements.q.value = query;
      form.dispatchEvent(new window.Event('submit', {cancelable:true}));
    }
    await new Promise(resolve => setImmediate(resolve));
    return Array.from(window.document.querySelectorAll('li a'), a => a.pathname);
  }
  assert.deepEqual(await results(), ['/', '/coas']);
  assert.equal(requests, 0);
  assert.equal(list.firstElementChild, first);
  assert.ok((await results('vial case')).includes('/product/vial-organizer'));
  assert.ok((await results('BPC157 capsules')).includes('/product/format-capsules-bpc-157-capsules'));
  await results('');
  assert.equal(list.innerHTML, initial);
  assert.equal(requests, 1);

  const direct = new JSDOM(html, {url:'https://getpurelabs.com/search?q=vial+case', runScripts:'outside-only'});
  t.after(() => direct.window.close());
  direct.window.fetch = window.fetch;
  direct.window.eval(navigation);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(direct.window.document.querySelector('li a[href="/product/vial-organizer"]'));
  assert.equal(requests, 2);
});
