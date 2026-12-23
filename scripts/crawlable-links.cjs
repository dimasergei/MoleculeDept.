'use strict';
// Final pass over the published storefront. Internal links point at canonical
// addresses only: retired routes go straight to their destination and noindexed
// query variants stop being separate crawl targets. crawlable-links.js puts the
// query back for shoppers before any other script runs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const esbuild = require('esbuild');
const {moveHref} = require('./public-route-consolidation.cjs');

const origin = 'https://getpurelabs.com';
// These two addresses still work, but name the calculators as canonical.
const calculators = {
  '/tools/mass-concentration':'/research-tools/mass-concentration',
  '/research-documentation/unit-converter':'/research-tools/unit-conversion',
};
const privateRoute = /^\/(?:account|my-account|admin|api|cart|checkout|invoice|pay|track-order|monthly-|bulk-checkout|bulk-orders\/checkout|subscribe-and-save\/checkout)/;
const skipped = /^(?:admin|account|monthly-orders|checkout|pay\.html|guest-|invoice|studio-|merchant-landing|storefront-v2)/;
// Shared lookup data repeated in every document. Family options and lot
// reports that belong to one page stay inline.
const shared = ['series-data','pure-lot-index'];

function href(raw) {
  let value = moveHref(raw);
  const local = value.startsWith(origin + '/') ? value.slice(origin.length) : value;
  if (!/^\/(?!\/)/.test(local)) return value;
  const route = local.match(/^[^?#]*/)[0];
  if (calculators[route]) value = value.replace(route, calculators[route]);
  if (privateRoute.test(route) || /\.[a-z0-9]{2,5}$/i.test(route)) return value;
  // Only a real query, never a question mark already inside a fragment.
  return value.replace(/^([^?#]*)\?(?=.)/, '$1#?');
}

function links(html) {
  // Leave script and style text untouched, including serialized React markup.
  return html.split(/(<(script|style)\b[\s\S]*?<\/\2\s*>)/gi).map((part, i) => {
    if (i % 3 === 2) return '';
    if (i % 3 === 1) return part;
    return part.replace(/(<a\b[^>]*?\shref=)(["'])([^"']*)\2/gi,
      (all, before, quote, value) => before + quote + href(value) + quote);
  }).join('');
}

function publish(out) {
  const asset = (name, code) => {
    const file = '/assets/crawl/' + createHash('sha256').update(code).digest('hex').slice(0, 12) + '-' + name + '.js';
    fs.mkdirSync(path.join(out, 'assets/crawl'), {recursive:true});
    fs.writeFileSync(path.join(out, file), code);
    return '<script defer src="' + file + '"></script>';
  };
  fs.rmSync(path.join(out, 'assets/crawl'), {recursive:true, force:true});
  const source = fs.readFileSync(path.join(__dirname, 'crawlable-links.js'), 'utf8');
  const restore = asset('links', esbuild.transformSync(source, {minify:true, target:'es2020'}).code);
  let pages = 0;

  function document(file, externalize=true) {
    const html = fs.readFileSync(file, 'utf8');
    let next = links(html);
    const head = [];
    if (next.includes('#?')) head.push(restore);
    if (externalize) for (const id of shared) {
      next = next.replace(new RegExp('<script\\b(?=[^>]*\\bid="' + id + '")(?=[^>]*\\btype="application/json")[^>]*>([^<]*)</script>'), (all, text) => {
        JSON.parse(text);
        head.push(asset(id, 'document.head.append(Object.assign(document.createElement("script"),' +
          JSON.stringify({type:'application/json', id, textContent:text}) + '))'));
        return '';
      });
    }
    if (next === html) return;
    // Deferred scripts run in document order, so these must precede the rest.
    // Keep the charset declaration first.
    const marked = next.replace(/<head\b[^>]*>(?:\s*<meta\b[^>]*\bcharset=[^>]*>)?/i, all => all + head.join(''));
    assert(!head.length || marked !== next, 'Missing head ' + file);
    fs.writeFileSync(file, marked);
    pages++;
  }
  (function visit(dir) {
    for (const entry of fs.readdirSync(path.join(out, dir), {withFileTypes:true})) {
      const name = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!/^(?:_next|assets)$/.test(name)) visit(name); }
      else if (name.endsWith('.html') && !skipped.test(name)) document(path.join(out, name));
    }
  })('');
  // The report search is assembled from this shell by a function, which also
  // reads its lot index, so keep the data inline there.
  if (path.resolve(out) === path.resolve(__dirname, '../public-build')) {
    document(path.join(__dirname, '../lib/public-catalog-shell.html'), false);
  }

  const analytics = path.join(out, 'marketing-analytics.js');
  // Identifier names stay readable for the public-path allowlist checks.
  fs.writeFileSync(analytics, esbuild.transformSync(fs.readFileSync(analytics, 'utf8'),
    {minifyWhitespace:true, minifySyntax:true, target:'es2020'}).code);
  console.log('Canonical internal links published on ' + pages + ' documents.');
}
module.exports = {href, links, publish};
