'use strict';
const assert = require('node:assert/strict');
const {publicReports, validateReport} = require('../../lib/coa-library.js');
const {skuKey} = require('../../lib/commerce-eligibility.js');
const {match, lotKey} = require('./lot.js');
const verified = require('../../data/verified-coas.json');

// Keep the public product slug and exact size string, including pack counts.
// Two different sizes which reduce to the same SKU cannot identify a record.
function certificateIndex(products, records = verified) {
  const sizes = new Map();
  for (const {id, options} of products) {
    for (const size of options) {
      const key = skuKey(id, size);
      if (key) sizes.set(key, sizes.has(key) ? null : {id, size});
    }
  }
  // Review fields stay server-side. Never consider supplier sheets, even if
  // a supplier lot and a released inventory lot have identical identifiers.
  const approved = records.filter(r => validateReport(r) && r.scope !== 'supplier_reference' &&
    r.inventory_lot_linked !== false && lotKey(r.lot) && r.report_date <= r.review_date);
  const seen = new Map();
  for (const row of approved) seen.set(row.id, (seen.get(row.id) || 0) + 1);
  const certificates = [];
  for (const r of publicReports(approved)) {
    const variant = sizes.get(r.sku_key);
    if (seen.get(r.id) !== 1 || !variant || variant.id !== r.product_id) continue;
    certificates.push({...r, size:variant.size});
  }
  return {products, certificates};
}

function manifest(home, shop) {
  const series = JSON.parse(home.match(/<script\b[^>]*\bid="series-data"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const offers = JSON.parse(shop.match(/<script\b[^>]*\bid="family-options"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const products = series.catalog.map(([,name,id]) => {
    const options = offers[id].options.map(v => v.size);
    assert(options.length && options.every(Boolean), 'Missing sizes for lot lookup '+id);
    return {id,name,options};
  }).sort((a,b) => a.name.localeCompare(b.name,'en',{numeric:true}));
  const json = JSON.stringify(certificateIndex(products)).replace(/</g,'\\u003c');
  return '<script type="application/json" id="pure-lot-index">'+json+'</script>';
}

// The generated shell provides storefront identities for the extra pack pages.
// Recheck approvals from the server registry for every printed link.
function serverIndex(shell) {
  const data = shell.match(/<script type="application\/json" id="pure-lot-index">([^<]*)<\/script>/);
  const products = data ? JSON.parse(data[1]).products : require('../../lib/catalog.json').map(
    p => ({id:p.id, name:p.name, options:p.variants.map(v=>v.size)}));
  return certificateIndex(products);
}
module.exports = {manifest, serverIndex, certificateIndex, match, lotKey};
