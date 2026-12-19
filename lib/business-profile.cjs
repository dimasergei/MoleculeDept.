'use strict';

const profile = require('../config/business-profile.json');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const phoneURL = value => { const digits=String(value).replace(/\D/g,''); return '+'+(digits.length===10?'1':'')+digits; };

function organizationSchema(site) {
  const home = new URL('/', site.origin).href;
  return {
    '@type':'Organization', '@id':home+'#organization', name:'PURE Labs', alternateName:'PURE', url:home,
    description:'PURE Labs publishes laboratory research material listings and supplier sample documentation. The U.S. catalog uses USD. Availability and fees depend on the receiving address.',
    logo:new URL('/apple-touch-icon-pure.png',home).href,
    email:site.support.email, telephone:phoneURL(site.company.phone),
    sameAs:profile.profiles.map(item=>item.url),
    areaServed:[{'@type':'Country',name:'United States'},{'@type':'Country',name:'Canada'}],
    subjectOf:{'@type':'WebPage',url:new URL('/delivery',home).href,name:'U.S. Delivery and Tracking'},
    address:{'@type':'PostalAddress',addressLocality:profile.location.city,addressRegion:profile.location.region,addressCountry:profile.location.country},
    location:{'@type':'Place',name:'Waterloo, Ontario, Canada',address:{'@type':'PostalAddress',addressLocality:profile.location.city,addressRegion:profile.location.region,addressCountry:profile.location.country}},
    contactPoint:{'@type':'ContactPoint',contactType:'Customer support',email:site.support.email,telephone:phoneURL(site.company.phone),url:new URL('/contact',home).href},
    hasMerchantReturnPolicy:{'@type':'MerchantReturnPolicy','@id':new URL('/refund-policy#returns',home).href,applicableCountry:profile.location.country,merchantReturnLink:new URL('/refund-policy',home).href}
  };
}

function aboutContent(site) {
  return `<header class="pure-business-intro"><p class="ap-eyebrow">ABOUT PURE</p><h1 id="pure-about-title">About PURE Labs</h1><p>PURE Labs publishes its catalog at <a href="/">getpurelabs.com</a>. We supply research peptides, blends and laboratory supplies. The U.S. catalog uses USD and U.S. orders are fulfilled within the United States. <a href="/local">Waterloo Region service</a> is listed separately for Canada.</p><p><a class="ap-button" href="/shop">Explore the catalogue</a> <a class="ap-button ap-button-secondary" href="/contact">Contact PURE</a></p></header>
  <div class="pure-business-grid"><section aria-labelledby="pure-about-orders"><h2 id="pure-about-orders">Ordering in the United States and Canada</h2><p>Product pages list each vial size and its current price. Review shipping services, payment methods, payable currency and the confirmed total for your receiving address at checkout.</p><p>Read the <a href="/buying-in-the-united-states">US buying guide</a> or <a href="/buying-in-canada">Canadian buying guide</a> for receiving and currency details. ${escape(site.shipping.freeSummary)} Processing and carrier transit are separate. Review the <a href="/shipping-policy">shipping policy</a> for estimates and conditions.</p><p><a href="/volume-pricing">Volume Pricing</a> combines strengths of the same compound toward its quantity tier. The builder shows the actual unit prices and total.</p></section>
  <section aria-labelledby="pure-about-shipping"><h2 id="pure-about-shipping">Shipping and tracking</h2><p>U.S. orders ship domestically with no import charges. Enter the receiving address at checkout to see the shipping services and fees for that location. Carrier transit begins after dispatch. See <a href="/delivery">U.S. delivery and tracking</a>.</p><p><a href="/track-order">Track an order</a></p></section>
  <section aria-labelledby="pure-about-testing"><h2 id="pure-about-testing">Product documentation</h2><p>The <a href="/coas">testing library</a> identifies the supplier sample, strength, reported lot and available original laboratory documents. A supplier report describes the sample named on that report. Its presence does not establish which lot will be assigned to your order.</p><p>An outside laboratory may have tested a supplier’s sample. That is not independent verification of your lot unless the report and the fulfilled vial share matching identifiers. HPLC and mass spectrometry answer different analytical questions; consult the original report for the actual test date and method. Our <a href="/research-documentation/reading-a-coa">annotated certificate guide</a> shows how to read an actual report and distinguish measured results from untested properties.</p></section>
  <section aria-labelledby="pure-editorial-process"><h2 id="pure-editorial-process">Editorial &amp; Corrections Policy</h2><p>PURE publishes this site and its <a href="/research-documentation">documentation guides</a>. We distinguish catalogue specifications, supplier reports and findings in cited scientific sources. Guides link to the sources used and identify publication or substantive updates where documented. The <a href="/research-tools">laboratory calculators</a> publish formulas and assumptions.</p><p>We correct unsupported statements and record the limits of the underlying evidence. Supplier reports and cited papers are not endorsements of PURE. To report an error, send the page address and the relevant source through our <a href="/corrections-policy">corrections process</a>.</p></section></div>
  <section class="pure-business-contact" aria-labelledby="pure-about-contact"><h2 id="pure-about-contact">Reach PURE</h2><dl><div><dt>Business location</dt><dd>Waterloo, Ontario, Canada</dd></div><div><dt>Email</dt><dd><a href="mailto:${escape(site.support.email)}">${escape(site.support.email)}</a></dd></div><div><dt>Phone</dt><dd><a href="tel:${escape(phoneURL(site.company.phone))}">${escape(site.company.phone)}</a></dd></div></dl><nav aria-label="PURE social profiles">${profile.profiles.map(item=>'<a href="'+escape(item.url)+'" rel="me noopener" target="_blank">'+escape(item.name)+'</a>').join('')}</nav><p>For an existing order, include your order number and checkout email. For a documentation request, include the compound, vial size and lot identifier if available.</p><p><a href="/refund-policy">Returns and refunds</a> · <a href="/shipping-policy">Shipping and fulfillment</a> · <a href="/contact">Support form</a></p><p>${escape(site.ruo)}</p></section>`;
}

module.exports={organizationSchema,aboutContent};
