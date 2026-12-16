'use strict';
// Run after export. Use --json to list individual gaps by row and label.
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {catalogPacks} = require('../nextzy-app/lib/catalog-packs.ts');
const {products} = require('../nextzy-app/lib/products.ts');
const {supplyPrice} = require('../nextzy-app/lib/supply-prices.ts');
const {FX_PPM} = require('../lib/storefront-fx');
const catalog = require('../lib/catalog.json');
const {itemsFromCatalog, priceLines} = require('../lib/manual-commerce.js');
const origin = 'https://getpurelabs.com';
const formats = ['vials','nasal-sprays','capsules','pens','creams','supplies'];

function inspect(file, fn) {
  const html = fs.readFileSync(path.join(__dirname, '../public-build', file), 'utf8');
  const dom = new JSDOM(html, {url: origin, contentType:file.endsWith('.xml') ? 'application/xml' : 'text/html'});
  try { return fn(dom.window.document); }
  finally { dom.window.close(); }
}
function blocked(doc, directives) {
  return [...doc.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]')]
    .some(meta => meta.content.toLowerCase().split(/[\s,]+/).some(value => directives.includes(value)));
}
const links = inspect('index.html', doc => {
  if (blocked(doc, ['none','nofollow'])) return new Set();
  return new Set([...doc.querySelectorAll('#catalog a[href]')]
    .filter(a => !a.matches('[rel~="nofollow" i], [download]') && !a.closest('noscript,template'))
    .map(a => a.href));
});
const sitemap = inspect('sitemap.xml', doc => new Set([...doc.querySelectorAll('loc')].map(loc => loc.textContent.trim())));

function priceProblem(row, id, label, offers, group) {
  const formatId = 'format-' + group + '-' + encodeURIComponent(row.name);
  const supply = supplyPrice(formatId, label);
  if (supply) {
    try {
      if(id.startsWith('format-')){
        const offer = offers?.get(label);
        if (offer?.priceCurrency !== 'USD' || Math.round(Number(offer.price)*100) !== supply.usdCents ||
            offer.displayUSD !== supply.usdCents || offer.displayCAD !== supply.cadCents) return 'Exported pack price mismatch';
      }
      const lines = itemsFromCatalog([{id:formatId, size:label, qty:1}], catalog);
      for (const [currency, fx, expected] of [['USD',1000000,supply.usdCents], ['CAD',FX_PPM,supply.cadCents]]) {
        const cents = priceLines(lines, 'member', currency, fx).subtotal_cents;
        if (!Number.isSafeInteger(cents) || cents <= 0 || cents !== expected) {
          return currency + ' supply mismatch, expected ' + expected + ' cents, got ' + cents;
        }
      }
      return;
    } catch (error) { return error.message; }
  }
  const pack = catalogPacks.find(p => p.name === row.name && p.label === label);
  if (pack && pack.id !== id) return 'Pack product mismatch';
  const size = pack?.size ?? row.sizes?.[label];
  const qty = pack?.qty ?? 1;
  const price = products.find(p => p.id === id)?.variants.find(v => v.size === size)?.priceUSD;
  if (!Number.isFinite(price) || price <= 0) return 'Missing price or variant';
  try {
    const lines = itemsFromCatalog([{id,size,qty}], catalog);
    const cents = priceLines(lines).subtotal_cents;
    const expected = Math.round(price * 100) * qty;
    const cad = priceLines(lines,'member','CAD',FX_PPM).subtotal_cents;
    if (cad !== Math.round(Math.round(price*100)*FX_PPM/1000000)*qty) return 'CAD checkout mismatch';
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents !== expected) {
      return 'Checkout mismatch, expected ' + expected + ' cents, got ' + cents;
    }
    if (offers) {
      const offer = offers.get(size);
      if (offer?.priceCurrency !== 'USD' || Number(offer.price) !== price) return 'Exported offer mismatch';
    }
  } catch (error) { return error.message; }
}

function audit(format, row) {
  const group = format === 'vials' ? 'products' : format;
  const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const id = row.productId || catalogPacks.find(p => p.name === row.name)?.id || 'format-' + group + '-' + slug;
  const route = '/product/' + id;
  const url = origin + route;
  const issues = [];
  let offers;
  if (!links.has(url)) issues.push('link');
  if (!sitemap.has(url)) issues.push('sitemap');
  try {
    inspect(route + '.html', doc => {
      const product = products.find(p => p.id === id);
      if (product) {
        offers = new Map();
        const script = doc.querySelector('.pure-viewer script[type="application/ld+json"]');
        try {
          const schema = JSON.parse(script?.textContent);
          for (const variant of schema.hasVariant || [schema]) {
            const offer = variant.offers;
            const size = product.variants.length === 1 ? product.variants[0].size : new URL(offer.url).searchParams.get('size');
            offers.set(size, offer);
          }
        } catch { issues.push('invalidOfferSchema'); }
      }
      if (!product) {
        offers = new Map();
        try {
          const schema = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
          const table = new Map([...doc.querySelectorAll('tr')].map(tr=>[tr.querySelector('th')?.textContent.trim(),tr.querySelector('td[data-pack-usd]')]));
          for(const variant of schema.hasVariant || [schema]){
            const cell = table.get(variant.size);
            offers.set(variant.size,{...variant.offers,displayUSD:Number(cell?.dataset.packUsd),displayCAD:Number(cell?.dataset.packCad)});
          }
        }catch {issues.push('invalidOfferSchema');}
      }
      if (doc.querySelectorAll('h1').length !== 1 || !doc.querySelector('h1').textContent.trim() ||
          doc.querySelector('link[rel="canonical"]')?.href !== url ||
          blocked(doc, ['noindex','none'])) issues.push('invalid');
    });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    issues.push('page');
  }
  const pricing = row.variants.map(label => ({label, problem:priceProblem(row, id, label, offers, group)})).filter(v => v.problem);
  return {format, name:row.name, route, issues, options:row.variants.length, pricing};
}
const rows = formats.flatMap(format => require('../nextzy-app/lib/variants/' + format + '.json').map(row => audit(format,row)));
const routeCounts = new Map();
for (const row of rows) routeCounts.set(row.route, (routeCounts.get(row.route) || 0) + 1);
for (const row of rows) {
  if (routeCounts.get(row.route) > 1) row.issues.push('duplicateRoute');
}
function summarize(list) {
  const count = issue => list.filter(row => row.issues.includes(issue)).length;
  return {rows:list.length, rowsSharingRoute:count('duplicateRoute'), missingPages:count('page'), invalidPages:list.filter(r => r.issues.includes('invalid') || r.issues.includes('invalidOfferSchema')).length, missingLinks:count('link'),
    missingSitemap:count('sitemap'), options:list.reduce((n,r) => n+r.options,0), pricingGaps:list.reduce((n,r) => n+r.pricing.length,0)};
}
const total = summarize(rows);
const gaps = rows.filter(r => r.issues.length || r.pricing.length);
const summary = Object.fromEntries(formats.map(f => [f,summarize(rows.filter(r => r.format === f))]));
summary.total = total;
if (process.argv.includes('--json')) console.log(JSON.stringify({scope:'local export and checkout only',summary,gaps},null,2));
else {
  console.log('Local export and checkout only. Production database unverified.');
  console.table(summary);
}
if (gaps.length || total.rows !== 92 || total.options !== 512) process.exitCode = 1;
