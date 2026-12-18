'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const lanes = require('../config/us-delivery-lanes.json');
const facts = require('../lib/public-site-facts.json');

const origin = facts.origin;
const hub = '/delivery';
const laneRoute = lane => hub + '/' + lane.slug;
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const days = (from, to) => from + '–' + to + ' business days';
const range = lane => days(Math.min(...lane.metros.map(area => area.fromDays)), Math.max(...lane.metros.map(area => area.toDays)));
const alphabetical = [...lanes].sort((a,b) => a.state.localeCompare(b.state));
const byCode = new Map(lanes.map(lane => [lane.code,lane]));
const routes = [hub,...alphabetical.map(laneRoute)];

function validateLanes() {
  assert.equal(lanes.length,12);
  assert.equal(byCode.size,12);
  assert.equal(new Set(routes).size,13);
  for(const lane of lanes){
    assert.match(lane.slug,/^[a-z]+(?:-[a-z]+)*$/);
    assert(lane.metros.length);
    for(const m of lane.metros) assert(m.area && Number.isSafeInteger(m.fromDays) && Number.isSafeInteger(m.toDays) && m.fromDays > 0 && m.fromDays <= m.toDays);
    assert.equal(new Set(lane.nearby).size,3);
    assert(lane.nearby.every(code => code !== lane.code && byCode.has(code)));
  }
}

function table(lane) {
  const records = lane
    ? lane.metros.map(metro => [esc(metro.area),days(metro.fromDays,metro.toDays)])
    : alphabetical.map(state => ['<a href="' + laneRoute(state) + '">' + esc(state.state) + '</a>',range(state)]);
  const labels = lane ? 'Area' : 'State';
  return '<table><caption>Planning estimates after dispatch</caption><thead><tr><th scope="col">' + labels + '</th><th scope="col">Transit</th></tr></thead><tbody>'
    + records.map(item => '<tr><th scope="row">' + item[0] + '</th><td>' + item[1] + '</td></tr>').join('') + '</tbody></table>';
}
function faq(lane) {
  const pairs=[
    ['When does transit start?', 'Transit starts when the order is dispatched. ' + facts.shipping.processingEstimate],
    ['How long does delivery take?', lane ? 'The areas listed above have planning estimates of ' + range(lane) + ' after dispatch. Check your address and available service for your order.' : 'Use the state table for planning estimates. Checkout lists the services available for your address.'],
    ['Are duties and taxes included?', 'The shipping rate alone does not establish whether duties, taxes or brokerage are prepaid. Check the confirmed terms for your order.'],
    ['Can I use a PO box?', 'Confirm address eligibility with support before placing an order. It depends on the available service and carrier.']
  ];
  if(!lane) pairs.push(['When will I get tracking?', 'The carrier is confirmed after dispatch. Check the shipment email for tracking details when available.'], ['What if a parcel is delayed or damaged?', 'Send your order reference, tracking number and any relevant photographs to support. The team reviews the shipment and applicable policy.']);
  return '<h2>Delivery questions</h2>' + pairs.map(([q,a]) => '<details><summary>' + esc(q) + '</summary><p>' + esc(a) + '</p></details>').join('');
}

function render(lane) {
  const route = lane ? laneRoute(lane) : hub;
  const title = lane ? 'Delivery to ' + lane.state : 'Delivery Across the United States';
  const description = lane ? 'Estimated transit after dispatch and delivery support for ' + lane.state + '.' : 'Compare U.S. delivery estimates by state and find shipping and tracking support.';
  const nearby = lane ? '<h2>Other state estimates</h2><ul>' + lane.nearby.map(code => {
    const other=byCode.get(code);
    return '<li><a href="' + laneRoute(other) + '">' + esc(other.state) + '</a></li>';
  }).join('') + '</ul>' : '';
  const breadcrumb = [['Home','/'],['Delivery',hub],...(lane ? [[lane.state,route]] : [])];
  const jsonLD = JSON.stringify({'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:breadcrumb.map(([name,url],i)=>({'@type':'ListItem',position:i+1,name,item:origin+url}))}).replace(/</g,'\\u003c');
  const intro = lane ? 'See estimates for ' + lane.metros.map(m=>m.area).join('; ') + '. Transit begins after dispatch and excludes order preparation.' : 'Orders are prepared in Waterloo, Ontario after payment is confirmed. The table lists planning ranges for 12 states; checkout confirms the services available for your shipping address.';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,follow"><title>' + esc(title) + ' | PURE</title><meta name="description" content="' + esc(description) + '"><link rel="canonical" href="' + origin + route + '"><script type="application/ld+json">' + jsonLD + '</script><style>body{font:1rem/1.65 system-ui,sans-serif;color:#18181b;background:#fff;margin:0}main{max-width:48rem;margin:auto;padding:2rem 1.25rem 4rem}nav a{margin-inline-end:.4em}h1{font-size:clamp(1.8rem,5vw,3rem);line-height:1.1}table{width:100%;border-collapse:collapse;table-layout:fixed}caption{text-align:start;font-weight:600;padding-block:.5rem}th,td{border-bottom:1px solid #d4d4d8;text-align:start;padding:.6rem;overflow-wrap:anywhere}details{padding:.65rem 0;border-bottom:1px solid #d4d4d8}a{color:#0645ad}a:focus-visible,summary:focus-visible{outline:2px solid #0645ad;outline-offset:3px}</style></head><body><main><nav aria-label="Breadcrumb">' + breadcrumb.map(([name,url],i)=>i===breadcrumb.length-1?'<span aria-current="page">'+esc(name)+'</span>':'<a href="'+url+'">'+esc(name)+'</a> / ').join('') + '</nav><h1>' + esc(title) + '</h1><p>' + esc(intro) + '</p>' + table(lane) + '<h2>Carrier and handling</h2><p>Carrier estimates vary by address. Temperature-controlled handling must be arranged separately when required. Contact support before ordering if your address or receiving arrangements have special requirements.</p>' + faq(lane) + nearby + '<p><a href="/shipping-policy">Shipping policy</a> · <a href="/track-order">Track an order</a> · <a href="mailto:' + esc(facts.support.email) + '">Delivery support</a></p></main></body></html>';
}

function publishPreview(output, config, env=process.env, io=fs) {
  if (env.VERCEL_ENV !== 'preview' || env.PURE_DELIVERY_PREVIEW !== '1') return [];
  validateLanes();
  const entries = [null,...alphabetical].map(lane => ({source:lane ? laneRoute(lane) : hub,
    destination:'/__delivery_preview/' + (lane ? lane.slug : 'index') + '.html',lane}));
  for(const {source} of entries)
    assert(![...(config.rewrites || []),...(config.redirects || [])].some(row => row.source === source),'Delivery route already exists: '+source);
  io.mkdirSync(path.join(output,'__delivery_preview'),{recursive:true});
  for(const {lane,destination} of entries) io.writeFileSync(path.join(output,destination.slice(1)),render(lane));
  const rewrites = entries.map(({source,destination}) => ({source,destination}));
  config.rewrites = [...rewrites,...(config.rewrites || [])];
  return rewrites;
}

module.exports = {publishPreview, render, routes, validateLanes};
