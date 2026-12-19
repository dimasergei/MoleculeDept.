'use strict';
const publicNavigation=require('../nextzy-app/lib/public-navigation.json');
const publicSubmenus=require('../nextzy-app/lib/public-navigation-submenus.json');

// Server-rendered pages keep real links so bag, account and search also work
// before hydration, on a form response and with scripting disabled.
function icon(content) {
  return `<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
}
const account=icon('<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2Z"/>');
const bag=icon('<path d="M5 7h14q1 0 1 1v12q0 1-1 1H5q-1 0-1-1V8q0-1 1-1ZM8 7C8 1 16 1 16 7"/>');
const search=icon('<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>');
const home=icon('<path d="M3 10 12 3l9 7v11h-6v-7H9v7H3Z"/>');
const catalog=icon('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>');
const cart=icon('<path d="M2 3h3l3 13h11l2-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>');

const navLinks=publicNavigation.map(([label,href])=>'<a href="'+href+'">'+label.replaceAll('&','&amp;')+'</a>').join('');
const mark='<svg aria-hidden="true" width="30" height="27" viewBox="0 0 30 27" fill="currentColor"><path d="M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z"/></svg>';
const esc=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function submenu(groups,label,mode){
  const panel='<div class="pure-submenu-panel" role="group" aria-label="'+esc(label)+' links">'+groups.map(group=>'<section><h3>'+esc(group.heading)+'</h3>'+group.links.map(([name,url])=>'<a href="'+esc(url)+'">'+esc(name)+'</a>').join('')+'</section>').join('')+'</div>';
  return mode==='desktop'?panel:'<details class="pure-submenu" name="pure-submenu-mobile"><summary aria-label="Show '+esc(label)+' links">'+icon('<path d="m6 9 6 6 6-6"/>')+'</summary>'+panel+'</details>';
}
function publicLinks(mode){
  return publicNavigation.map(([label,href])=>{
    const groups=publicSubmenus[label]||[];
    return '<div class="pure-public-nav-item"><a data-primary-link href="'+esc(href)+'">'+esc(label)+'</a>'+
      (groups.length?submenu(groups,label,mode):'')+'</div>';
  }).join('');
}
const mobileNav='<details class="pure-public-menu"><summary aria-label="Open navigation">'+icon('<path d="M4 9h16M4 15h16"/>')+'</summary><nav aria-label="Mobile store navigation">'+publicLinks('mobile')+'</nav></details>';
function makeHeader(identity, publicPage=false) {
  return `<header class="plain-top pure-header${publicPage?' pure-public-header':''}">
  <div class="pure-identity">
    ${publicPage?'':'<a href="/" aria-label="Go back" data-plain-back>'+icon('<path d="m15 18-6-6 6-6"/>')+'</a>'}
    <a href="/" class="pure-wordmark" aria-label="Pure Labs home">${identity}</a>
  </div>
  <nav class="pure-links" aria-label="Store">
    ${publicPage?publicLinks('desktop'):navLinks}
  </nav>
  <div class="pure-actions">
    <a href="/search" aria-label="Search">${search}</a>
    ${publicPage?'':'<a href="/my-account" class="pure-account" aria-label="My account">'+account+'</a>'}
    <a href="/cart" aria-label="Open checkout" data-plain-bag>${bag}<span aria-hidden="true"></span></a>
    ${publicPage?mobileNav:''}
  </div>
${publicPage?'<script defer src="/public-store-nav.js"></script>':''}
</header>`;
}
const header = makeHeader('Pure');
const publicHeader=makeHeader(mark,true);
const productHeader=publicHeader;
// Preserve the preexisting native/sign-in/processor UI where its transitions own the shell.
const isPrivateShell = filename => /^(?:account|my-account|checkout|checkout-result|checkout-address|pay|guest-interac-pay|cart|track-order|invoice|research-checkout|research-builder|monthly-orders|bulk-orders|subscribe-and-save|gift-cards|spin-and-save|admin|studio|merchant-landing)(?:[./-]|$)/.test(filename.replace(/^__pure_design\/(?:pages|variants)\//,''));

const publicFooter = `<footer class="plain-footer pure-footer">
  <nav aria-label="Customer service">
    <a class="pure-mobile-link" href="/research-documentation">Science</a><a class="pure-mobile-link" href="/coas">Testing</a><a href="/about">About</a><a href="/local">Waterloo Region service</a><a class="pure-mobile-link" href="/research-tools">Calculators</a><a class="pure-mobile-link" href="/delivery">U.S. Shipping</a>
    <a href="/customer-care">Customer Care</a><a href="/store-terms">Terms</a><a href="/store-privacy">Privacy</a>
    <a href="/privacy-choices">Do Not Sell or Share My Personal Information</a>
  </nav>
</footer>`;
const footer = publicFooter + `
<nav class="pure-dock" aria-label="Quick links">
  <a href="/" aria-label="Home">${home}</a>
  <a href="/#catalog" aria-label="Catalog">${catalog}</a>
  <a href="/cart" aria-label="Open checkout" data-plain-bag>${cart}<span aria-hidden="true"></span></a>
  <a href="/my-account" aria-label="My account">${account}</a>
</nav>`;

function page(title, mainHTML) {
  const escaped = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaped}</title><link rel="stylesheet" href="/assets/plain-store.css"><link rel="stylesheet" href="/assets/pure-light.css"><script defer src="/assets/plain-store.js"></script></head><body>${header}<main>${mainHTML}</main>${footer}</body></html>`;
}
module.exports = {header, publicHeader, productHeader, isPrivateShell, footer, publicFooter, page};
