'use strict';

// The one public header and footer. Used for the built pages and for the few
// pages the API renders itself.
const {name, support, company} = require('../config/brand.json');
// One postal address, written once: "1209 Mountain Road Pl NE, Ste R, Albuquerque, NM 87110, United States".
const postal = `${company.street}, ${company.city}, ${company.region} ${company.postalCode}, ${company.countryName}`;
const operator = `${name} is a store operated by ${company.legalName}`;
const navigation = [['Peptides', '/peptides'], ['Lab Reports', '/lab-reports'], ['Reference', '/reference'], ['Lab Accounts', '/lab-accounts'], ['Support', '/support']];
const icons = '<link rel="icon" href="/icon.svg" type="image/svg+xml" sizes="any"><link rel="icon" href="/icon-96.png" type="image/png" sizes="96x96"><link rel="apple-touch-icon" href="/icon-apple.png"><link rel="manifest" href="/site.webmanifest">';
const line = path => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const bagIcon = line('<path d="M5 7h14q1 0 1 1v12q0 1-1 1H5q-1 0-1-1V8q0-1 1-1ZM8 7C8 1 16 1 16 7"/>');
const links = navigation.map(([label, href]) => `<a href="${href}">${label}</a>`).join('');

const header = `<section class="lab-notice" aria-label="Research use">For laboratory research only. Not for human or animal use.</section>
<header class="lab-header">
  <a class="lab-brand" href="/" aria-label="${name} home">${name}</a>
  <nav class="lab-nav" aria-label="Main">${links}</nav>
  <div class="lab-tools">
    <a href="/account" aria-label="Your account">${line('<circle cx="12" cy="7.5" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>')}</a>
    <a href="/checkout" data-lab-bag aria-label="Open bag">${bagIcon}<span data-lab-count hidden></span></a>
    <details class="lab-menu"><summary aria-label="Menu">${line('<path d="M4 8h16M4 16h16"/>')}</summary><nav aria-label="Main menu">${links}<a href="/account">Your account</a></nav></details>
  </div>
</header>`;

const footer = `<footer class="lab-footer">
  <div><p class="lab-lead">Research materials for approved laboratories and businesses in the United States. Buyers must be 21 or older.</p>
    <p><a href="mailto:${support}">${support}</a></p>
    <address class="lab-where">${name} is a store operated by <span class="lab-keep">${company.legalName}</span><br>${company.street}<br>${company.city}, ${company.region} ${company.postalCode}, ${company.countryName}</address></div>
  <nav aria-label="Store"><h2>Store</h2>${[...navigation.filter(([, href]) => href !== '/reference'), ['About', '/about'], ['Is it legit?', '/is-molecule-dept-legit'], ['Compare stores', '/compare'], ['Discounts', '/discounts'], ['Affiliates', '/affiliates']].map(([label, href]) => `<a href="${href}">${label}</a>`).join('')}</nav>
  <nav aria-label="Reference"><h2>Reference</h2><a href="/reference">CAS and mass table</a><a href="/reference/peptide-coa">Reading a COA</a><a href="/reference/peptide-storage">Peptide storage</a><a href="/reference/peptide-calculator">Peptide calculator</a></nav>
  <nav aria-label="Orders"><h2>Orders</h2><a href="/account">Your account</a><a href="/track-order">Track an order</a><a href="/shipping-policy">Shipping</a><a href="/refund-policy">Refunds</a></nav>
  <nav aria-label="Policies"><h2>Policies</h2><a href="/research-use-policy">Research use</a><a href="/terms-and-conditions">Terms</a><a href="/commercial-terms">Checkout terms</a><a href="/privacy-policy">Privacy</a><a href="/privacy-choices">Privacy choices</a></nav>
  <p class="lab-legal">All materials are sold for laboratory research only. They are not drugs, supplements, foods or cosmetics, and are not for human or animal use.</p>
  <a class="lab-sign" href="/" aria-label="${name} home"><img src="/assets/lab-store/sign.svg" alt="" width="1360" height="216" loading="lazy"></a>
</footer>`;

module.exports = {navigation, header, footer, icons, bagIcon, company, postal, operator};
