'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const url='https://getpurelabs.com/delivery';

function render(){
  return '<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>U.S. Delivery and Tracking | PURE</title><meta name="description" content="How PURE ships U.S. orders, when transit begins, what checkout shows, and how to track a shipment or report a delivery problem."><link rel="canonical" href="'+url+'"><style>body{font:1rem/1.65 system-ui,sans-serif;color:#18181b;background:#fff;margin:0}main{max-width:47rem;margin:auto;padding:2.5rem 1.25rem 4rem}h1{font-size:clamp(1.9rem,5vw,3.2rem);line-height:1.1}h2{font-size:1.3rem;margin-top:2rem}a{color:#0645ad}a:focus-visible{outline:2px solid #0645ad;outline-offset:3px}</style></head><body><main><nav aria-label="Breadcrumb"><a href="/">Home</a> / <span aria-current="page">U.S. delivery</span></nav><h1>U.S. Delivery and Tracking</h1>'
  +'<p>U.S. orders ship from within the United States. No import charges apply to those domestic shipments. This does not exclude applicable sales tax or the delivery charges listed at checkout.</p>'
  +'<h2>What checkout shows</h2><p>Enter the shipping address, including the ZIP code and any suite or department. Checkout shows which delivery services are available for that address, the shipping charge, and the final payable total. See the <a href="/shipping-policy">shipping policy</a> and <a href="/commercial-terms">checkout terms</a> for rates and eligibility.</p>'
  +'<h2>Preparation, dispatch and transit</h2><p>Order preparation happens before dispatch. Dispatch is when the parcel is handed to the carrier; transit begins at that point. A transit estimate is not a promise from the date you pay. The carrier and tracking details are confirmed at dispatch when available.</p>'
  +'<h2>Tracking and delivery problems</h2><p>Check your dispatch email or use <a href="/track-order">Track Order</a> with your order details. If a parcel is late, missing or damaged, keep your tracking details, packaging and relevant photographs. <a href="/contact">Contact support</a> with your order reference and review the <a href="/refund-policy">refund policy</a> for eligibility and reporting requirements.</p>'
  +'<h2>Special receiving requirements</h2><p>Check with <a href="/contact">support</a> before placing an order if your receiving location requires special arrangements. For orders outside the United States, use the <a href="/shipping-policy">shipping policy</a> for destination-specific information.</p></main></body></html>';
}

function publish(output,io=fs){
  const target=path.join(output,'delivery.html');
  const sitemap=path.join(output,'sitemap.xml');
  const xml=io.readFileSync(sitemap,'utf8');
  assert(/<\/urlset>\s*$/.test(xml),'Missing final sitemap root');
  const entry='<loc>'+url+'</loc>';
  assert(xml.split(entry).length<=2,'Duplicate delivery sitemap entry');
  io.writeFileSync(target,render());
  if(!xml.includes(entry))io.writeFileSync(sitemap,xml.replace(/<\/urlset>(\s*)$/,'<url>'+entry+'</url>\n</urlset>$1'));
}
function verifyPublished(output,config,io=fs){
  const rewrite=(config.rewrites || []).find(rule=>rule.source==='/delivery'&&!rule.has?.length&&!rule.missing?.length);
  assert.equal(rewrite?.destination,'/delivery.html','Early release has no native delivery rewrite');
  const doc=io.readFileSync(path.join(output,rewrite.destination.slice(1)),'utf8');
  assert(doc.includes(url) && doc.includes('No import charges apply to those domestic shipments'),'Early release has no domestic delivery document');
  const sitemap=io.readFileSync(path.join(output,'sitemap.xml'),'utf8');
  assert.equal(sitemap.split('<loc>'+url+'</loc>').length,2,'Delivery must appear once in the final sitemap');
}
module.exports={render,publish,verifyPublished};
