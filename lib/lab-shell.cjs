'use strict';

// The one public header and footer. Used for the built pages and for the few
// pages the API renders itself.
const navigation = [['Peptides', '/peptides'], ['Lab Reports', '/lab-reports'], ['Lab Accounts', '/lab-accounts'], ['Support', '/support']];
const mark = '<svg aria-hidden="true" viewBox="0 0 30 27" width="26" height="23" fill="currentColor"><path d="M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z"/></svg>';
const line = path => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const links = navigation.map(([label, href]) => `<a href="${href}">${label}</a>`).join('');

const header = `<p class="lab-notice">For laboratory research only. Not for human or animal use.</p>
<header class="lab-header">
  <a class="lab-brand" href="/" aria-label="Pure Labs home">${mark}<span>Pure Labs</span></a>
  <nav class="lab-nav" aria-label="Main">${links}</nav>
  <div class="lab-tools">
    <a href="/account" aria-label="Your account">${line('<circle cx="12" cy="7.5" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>')}</a>
    <a href="/checkout" data-lab-bag aria-label="Open bag">${line('<path d="M5 7h14q1 0 1 1v12q0 1-1 1H5q-1 0-1-1V8q0-1 1-1ZM8 7C8 1 16 1 16 7"/>')}<span data-lab-count hidden></span></a>
    <details class="lab-menu"><summary aria-label="Menu">${line('<path d="M4 8h16M4 16h16"/>')}</summary><nav aria-label="Main menu">${links}</nav></details>
  </div>
</header>`;

const footer = `<footer class="lab-footer">
  <div><a class="lab-brand" href="/" aria-label="Pure Labs home">${mark}<span>Pure Labs</span></a>
    <p>Research materials for approved laboratories and businesses in the United States. Buyers must be 21 or older.</p></div>
  <nav aria-label="Store"><h2>Store</h2>${links}</nav>
  <nav aria-label="Orders"><h2>Orders</h2><a href="/account">Your account</a><a href="/track-order">Track an order</a><a href="/shipping-policy">Shipping</a><a href="/refund-policy">Refunds</a></nav>
  <nav aria-label="Policies"><h2>Policies</h2><a href="/research-use-policy">Research use</a><a href="/terms-and-conditions">Terms</a><a href="/commercial-terms">Checkout terms</a><a href="/privacy-policy">Privacy</a><a href="/privacy-choices">Privacy choices</a></nav>
  <p class="lab-legal">All materials are sold for laboratory research only. They are not drugs, supplements, foods or cosmetics, and are not for human or animal use.</p>
</footer>`;

module.exports = {navigation, mark, header, footer};
