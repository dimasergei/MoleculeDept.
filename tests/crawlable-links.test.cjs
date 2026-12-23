'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {href, links, publish} = require('../scripts/crawlable-links.cjs');
const restore = fs.readFileSync(path.join(__dirname, '../scripts/crawlable-links.js'), 'utf8');

test('published links use the canonical address and keep the selection in the fragment', () => {
  assert.equal(href('/product/vip?size=5mg'), '/product/vip#?size=5mg');
  assert.equal(href('/coas?product=vip&amp;size=5mg#report-1'), '/coas#?product=vip&amp;size=5mg#report-1');
  assert.equal(href('https://getpurelabs.com/?currency=CAD&lang=fr'), 'https://getpurelabs.com/#?currency=CAD&lang=fr');
  assert.equal(href('/skin-research'), '/shop/skin-research');
  assert.equal(href('/guides/cold-chain'), '/research-documentation/storage-records-for-research-peptides');
  assert.equal(href('/tools/mass-concentration'), '/research-tools/mass-concentration');
  assert.equal(href('/account/purchases?product_review=vip'), '/account/purchases#?product_review=vip');
  assert.equal(href('/account/purchases?page=2'), '/account/purchases?page=2');
  for (const same of ['/product/vip', '/product/vip#?size=5mg', '#lineup', '/faq#why?', '/account/login?returnTo=%2F',
    '/checkout?step=2', '/downloads/a.pdf?v=2', '//cdn.example/a?b=1', 'https://example.com/a?b=1', 'mailto:a@example.com?subject=x']) {
    assert.equal(href(same), same);
  }
  const script = '<script>x=\'<a href="/a?size=1">\'</script>';
  assert.equal(links('<a class="b" href="/a?size=1">A</a>' + script), '<a class="b" href="/a#?size=1">A</a>' + script);
});

test('the browser restores every query before other deferred scripts and handles early clicks', () => {
  const html = '<a id="a" href="/coas#?product=vip&amp;size=5mg#report-1">A</a><a id="b" href="#top">B</a><template><a href="/a#?q=1">C</a></template>';
  const dom = new JSDOM(html, {url:'https://getpurelabs.com/product/vip', runScripts:'outside-only'});
  dom.window.eval(restore);
  const doc = dom.window.document;
  assert.equal(doc.getElementById('a').getAttribute('href'), '/coas?product=vip&size=5mg#report-1');
  assert.equal(doc.getElementById('b').getAttribute('href'), '#top');
  assert.equal(doc.querySelector('template').content.querySelector('a').getAttribute('href'), '/a?q=1');
  dom.window.close();
  let opened;
  new Function('location', restore)({hash:'#?size=10mg#reviews', pathname:'/product/vip', replace:url => { opened = url; }});
  assert.equal(opened, '/product/vip?size=10mg#reviews');
});

test('publishing externalizes shared data and orders the restore script first', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-crawl-'));
  t.after(() => fs.rmSync(out, {recursive:true, force:true}));
  const page = '<!doctype html><html><head><meta charset="utf-8"><script defer src="/x.js"></script></head><body><a href="/product/vip?size=5mg">5mg</a>' +
    '<script id="series-data" type="application/json">{"a":"\\u003cb>"}</script></body></html>';
  fs.writeFileSync(path.join(out, 'shop.html'), page);
  fs.writeFileSync(path.join(out, 'admin-orders.html'), page);
  fs.writeFileSync(path.join(out, 'marketing-analytics.js'), '// note\nconst publicPaths = new Set(["/"]);\nuse(publicPaths);\n');
  publish(out);
  const first = fs.readFileSync(path.join(out, 'shop.html'), 'utf8');
  const doc = new JSDOM(first).window.document;
  const scripts = [...doc.querySelectorAll('script')].map(s => s.getAttribute('src'));
  assert.match(scripts[0], /-links\.js$/);
  assert.match(scripts[1], /-series-data\.js$/);
  assert.equal(scripts[2], '/x.js');
  const dom = new JSDOM('', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync(path.join(out, scripts[1]), 'utf8'));
  assert.deepEqual(JSON.parse(dom.window.document.getElementById('series-data').textContent), {a:'<b>'});
  assert.equal(fs.readFileSync(path.join(out, 'admin-orders.html'), 'utf8'), page);
  const analytics = fs.readFileSync(path.join(out, 'marketing-analytics.js'), 'utf8');
  assert(!analytics.includes('note') && analytics.trim().split('\n').length === 1);
});

test('the public worksheets can be read by search and AI crawlers', () => {
  for (const name of ['coa-review', 'supplier-comparison', 'record-handoff']) {
    const file = 'downloads/research/' + name + '-worksheet.html';
    const doc = new JSDOM(fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).window.document;
    assert(!doc.querySelector('meta[name="robots"]'), file);
    // Publishing replaces the page header and footer, so both must sit in main.
    assert.equal(doc.querySelectorAll('main h1').length, 1);
    assert(doc.querySelector('main footer'));
    assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://getpurelabs.com/' + file);
  }
});
