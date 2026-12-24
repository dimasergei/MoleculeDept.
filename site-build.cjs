'use strict';
/** Builds the unified storefront without changing catalog prices or payment handlers. */
const fs = require('node:fs');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(fs.readFileSync('products.js','utf8')+';globalThis.catalog=CATALOG;',context,{timeout:1000});
const products=context.catalog;
const variants=products.reduce((n,p)=>n+p.variants.length,0);
const {free_shipping_threshold_cents:freeShippingThreshold}=JSON.parse(fs.readFileSync('config/checkout.json','utf8'));
const {shippingGoalMarkup}=require('./lib/public-shipping-goal.cjs');
const primaryLinks=[['Products','/shop','shop'],['Testing','/coas','coas'],['Resources','/research-documentation'],['Shipping','/shipping-policy'],['Volume Pricing','/volume-pricing']];
const {shopSheet} = require('./shop-navigation.cjs');
const accountLinks=[['Overview','/my-account'],['Orders','/account/purchases'],['Track','/track-order'],['Profile','/account/profile']];
function menuLinks(items){
 return items.map(([label,url,translation])=>`<a href="${url}"${translation?` data-ap-i18n="${translation}"`:''}>${label}</a>`).join('');
}
const mobileNavigation=shopSheet('ap-mobile-menu');
const header=`<a class="ap-skip" href="#ap-main">Skip to content</a>
<div class="ap-announcement pure-offer-active" data-free-shipping-cents="${freeShippingThreshold}" data-free-shipping-currency="USD"><a href="/shipping-policy" class="pure-offer-trigger pure-shipping-slide" data-default-offer aria-label="Free shipping. See shipping details."><span class="pure-offer-buy">Free shipping</span><strong class="pure-offer-free"><span data-shipping-goal>${shippingGoalMarkup()}</span>+</strong><span class="pure-offer-action">Details</span></a></div>
<header class="ap-header ap-header-compact"><div class="ap-header-main ap-container">
 <div class="ap-header-start">
  <button class="ap-icon ap-menu-toggle" type="button" aria-label="Open navigation" aria-expanded="false" aria-controls="ap-mobile-menu" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 4h20M2 12h20M2 20h20"/></svg></button>
  <nav id="ap-nav" class="ap-nav" aria-label="Main navigation">${menuLinks(primaryLinks)}</nav>
 </div>
 <a class="ap-brand" href="/" aria-label="PURE home"><span class="ap-mark" aria-hidden="true"><i></i><i></i><i></i></span><span><span class="pure-wordmark">PURE</span><small>RESEARCH, RECONSIDERED.</small></span></a>
 <div class="ap-header-actions"><button class="ap-icon ap-header-search" type="button" data-action="search" aria-label="Search compounds and pages" aria-haspopup="dialog" aria-controls="ap-search-dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></button><div class="ap-header-dropdown ap-account-dropdown" data-header-menu><a class="ap-icon" href="/my-account" aria-label="My account" data-menu-trigger aria-expanded="false" aria-controls="ap-account-menu"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg></a><div id="ap-account-menu" class="ap-header-popover" hidden>${menuLinks(accountLinks)}</div></div><button class="ap-icon" type="button" data-action="cart" aria-label="Open cart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16l-1 14H5L4 7Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/></svg><span class="ap-cart-count" hidden>0</span></button></div>
</div>${mobileNavigation}</header>`;
const footer=`<footer class="ap-footer"><div class="ap-container ap-footer-grid"><div><a class="ap-brand" href="/"><span class="ap-mark" aria-hidden="true"><i></i><i></i><i></i></span><span><span class="pure-wordmark">PURE</span></span></a><p>Research compounds, product documentation, and straightforward ordering for laboratories and research teams.</p></div><details class="pure-footer-links" open><summary>Popular</summary><div><a href="/shop">Products</a><a href="/coas">Testing</a><a href="/research-documentation">Resources &amp; guides</a><a href="/research-tools">Laboratory calculators</a><a href="/research-glossary">Scientific glossary</a><a href="/subscribe-and-save">Subscribe &amp; Save</a><a href="/partner-program">Partner Program</a></div></details><details class="pure-footer-links" open><summary>Useful Links</summary><div><a href="/about">About PURE</a><a href="/my-account">My Account</a><a href="/volume-pricing">Volume Pricing</a><a href="/memberships">Memberships</a><a href="/gift-cards">Gift Cards</a><a href="/track-order">Track Order</a><a href="/contact">Contact Us</a><a href="/faq">FAQ</a></div></details><details class="pure-footer-links" open><summary>Connect</summary><div><a href="/buying-in-the-united-states">US buying guide</a><a href="/buying-in-canada">Canadian buying guide</a><a href="/shipping-policy">Shipping policy</a><a href="/refund-policy">Returns & refunds</a><a href="/privacy-policy">Privacy policy</a><a href="/terms-and-conditions">Terms & conditions</a><a href="/research-use-policy">Research-use policy</a></div></details></div><div class="ap-container ap-footer-bottom"><span>© <span id="year">2026</span> PURE.</span><span>Laboratory research only. Not for human or animal use.</span><a href="/research-use-policy">Research-use policy</a></div><label class="ap-container pure-currency-control" hidden>Display currency <select data-currency-select aria-label="Display currency"><option value="auto">Automatic</option><option value="USD">USD</option><option value="CAD">CAD</option></select></label><div class="ap-container pure-footer-contact" aria-label="Contact PURE"><!-- business-contact --></div></footer>`;
const searchDialog=`<dialog id="ap-search-dialog" class="ap-dialog ap-search-dialog" aria-labelledby="ap-search-title"><h2 id="ap-search-title" class="ap-sr">Search PURE</h2><div class="pure-search-bar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><label class="ap-sr" for="ap-global-search">Search compounds, policies, and pages</label><input id="ap-global-search" type="search" maxlength="120" placeholder="Search compounds, policies, pages..." autocomplete="off" autofocus><button type="button" data-action="close-dialog" aria-label="Close search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><section class="pure-popular-searches" aria-labelledby="pure-popular-searches-title"><h3 id="pure-popular-searches-title">Popular searches</h3><div>${['BPC-157','NAD+ Max','Reconstitution','Shipping','COA'].map(term=>`<button type="button" data-action="popular-search" data-search="${term}">${term}</button>`).join('')}</div></section><div id="ap-search-results" aria-live="polite" aria-atomic="false"></div></dialog>`;
const dialogs=`${searchDialog}
<dialog id="ap-cart-dialog" class="ap-dialog ap-cart-dialog" aria-labelledby="ap-cart-title"><div class="ap-dialog-head"><h2 id="ap-cart-title">Your Cart</h2><button type="button" data-action="close-dialog" aria-label="Close cart">×</button></div><div id="ap-cart-content"></div></dialog>
<dialog id="ap-compare-dialog" class="ap-dialog ap-compare-dialog" aria-labelledby="ap-compare-title"><div class="ap-dialog-head"><h2 id="ap-compare-title">Compare your selections</h2><button data-action="close-dialog" aria-label="Close comparison">×</button></div><div id="ap-compare-content"></div></dialog>
<dialog id="ap-age-dialog" class="ap-dialog ap-age-dialog" aria-labelledby="ap-age-title" aria-describedby="ap-age-rules">
<button type="button" class="labs-dismiss" aria-label="Dismiss age notice" data-action="age-dismiss">×</button><span class="ap-eyebrow">PURE Labs · Research materials</span><h2 id="ap-age-title">Welcome to PURE</h2>
<p data-age-loading data-i18n="welcomeLoading" role="status">Checking the entry age for your location…</p>
<div data-age-options hidden><p id="ap-age-rules" data-age-rules></p><p data-age-research></p>
<button class="ap-button" type="button" data-action="age-confirm" disabled>Confirm and enter</button>
<button class="ap-text-button" type="button" data-action="age-exit" disabled>I don’t meet the age requirement</button>
<p id="ap-age-message" role="status"></p></div>
<p><a href="/research-use-policy" data-age-research-link>Research-use policy</a> · <a href="/terms-and-conditions" data-age-terms-link>Terms and conditions</a></p></dialog>
<div id="ap-toast" class="ap-toast" role="status" aria-live="polite" hidden></div><div id="ap-compare-bar" class="ap-compare-bar" hidden></div>`;
const head=`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Research compounds, product documentation, and straightforward ordering for laboratories and research teams."><link rel="preload" href="/assets/fonts/archivo-latin-variable.woff" as="font" type="font/woff" crossorigin><link rel="stylesheet" href="/storefront-v2.css?v=2"><link rel="stylesheet" href="/cart-reference.css"><link rel="stylesheet" href="/storefront-navigation.css"><link rel="stylesheet" href="/pure-currency.css"><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%23163832'/%3E%3Ctext x='32' y='40' text-anchor='middle' font-size='22' font-family='Arial' fill='white'%3EAP%3C/text%3E%3C/svg%3E">`;
const scripts=`<script src="/storefront-navigation.js"></script><script src="/products.js"></script><script src="/product-images.js"></script><script src="/display-pricing.js"></script><script src="/locale.js"></script><script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script><script src="/quantity-pricing.js?v=20261118"></script><script src="/storefront-v2.js?v=20261122-clean-offers"></script><script src="/workspace-v2.js?v=17"></script><script src="/cart-nmi-express.js"></script><script src="/cart-reference.js"></script>`;
const homeFallback=`<section class="ap-container ap-page-intro"><span class="ap-eyebrow">PURE</span><h1>CUTTING EDGE<br>PURITY</h1><p>Research compounds, product documentation, and straightforward ordering for laboratories and research teams.</p><a class="ap-button" href="/shop">SHOP NOW</a><noscript><p>Enable JavaScript to filter products and place an order. For assistance, email support@moleculedept.com.</p></noscript></section>`;
const shell=`<!doctype html><html lang="en-US"><head><title>PURE | Cutting Edge Purity</title>${head}</head><body class="ap-site">${header}<main id="ap-main">${homeFallback}</main>${footer}${dialogs}${scripts}</body></html>`;
for(const name of ['index.html','storefront-v2.html','bulk-orders.html','coas.html'])fs.writeFileSync(name,shell);
let account=fs.readFileSync('account.html','utf8');
account=account.includes('class="ap-skip"')?account.replace(/<a class="ap-skip"[\s\S]*?<\/header>/,header):account.replace(/<div class="announce">[\s\S]*?<\/header>/,header);
account=account.replace(/<footer[\s\S]*?<\/footer>/,footer);
if(!account.includes('storefront-v2.css'))account=account.replace('</head>','<link rel="stylesheet" href="/storefront-v2.css?v=2"></head>');
account=account.replace('<body>','<body class="ap-site ap-account-site">');
if(!account.includes('id="ap-search-dialog"'))account=account.replace('<script src="/account.js">',dialogs+'<script src="/products.js"></script><script src="/product-images.js"></script><script src="/display-pricing.js"></script><script src="/locale.js"></script><script src="/quantity-pricing.js?v=20261118"></script><script src="/storefront-v2.js?v=20261122-clean-offers"></script><script src="/workspace-v2.js?v=17"></script><script src="/account.js">');
else account=account.replace(/<dialog id="ap-search-dialog"[\s\S]*?<\/dialog>/,searchDialog);
account=account.replace('<main class="account-page">','<main class="account-page" id="ap-main-account">');
account=account.replace('href="#ap-main"','href="#ap-main-account"');
if(!account.includes('/storefront-navigation.css'))account=account.replace('</head>','<link rel="stylesheet" href="/storefront-navigation.css"></head>');
if(!account.includes('/pure-currency.css'))account=account.replace('</head>','<link rel="stylesheet" href="/pure-currency.css"></head>');
if(!account.includes('/storefront-navigation.js'))account=account.replace('<script src="/products.js">','<script src="/storefront-navigation.js"></script><script src="/products.js">');
// Account and checkout use the same header cart as the storefront, including
// server-priced totals and hosted Apple Pay / Google Pay shortcuts.
if(!account.includes('href="/cart-reference.css"'))account=account.replace('</head>','<link rel="stylesheet" href="/cart-reference.css"></head>');
if(!account.includes('src="/cart-reference.js"'))account=account.replace('<script src="/account.js">','<script src="/cart-reference.js"></script><script src="/account.js">');
fs.writeFileSync('account.html',account);
let js=fs.readFileSync('account.js','utf8');
js=js.replace("if(['/account/membership','/account/subscriptions'].includes(p))return go('/account');",'')
 .replace("if(p==='/research-checkout'||p==='/research-builder'||p==='/research-subscriptions')return go('/shop');",'')
 .replace("['/account/points','/account/store-credit','/account/partner'].includes(p)","['/account/points','/account/store-credit','/account/partner','/account/membership'].includes(p)")
 .replace("['/account/points','/account/store-credit','/account/partner','/account/membership'].includes(p)){if(!user)return go('/account/login');", "['/account/points','/account/store-credit','/account/partner','/account/membership'].includes(p)){if(!user)return go('/account/login?returnTo='+encodeURIComponent(accountReturnDestination(p)));");

js=js.replace("const p=location.pathname.replace(/\\/$/,'')||'/account';","const p=location.pathname.replace(/^\\/my-account(?=\\/|$)/,'/account').replace(/\\/$/,'')||'/account';if(p==='/account/stack'||p==='/account/subscriptions')return go('/account/membership');");
const start=js.indexOf('function placeholder('),end=js.indexOf('async function orders()',start);
if(start<0||end<0)throw Error('Account panel integration point not found.');
js=js.slice(0,start)+`function placeholder(path){const labels={'/account/membership':'Membership','/account/points':'Points','/account/store-credit':'Store credit','/account/partner':'Partner workspace'};root.innerHTML=head(labels[path]||'Workspace')+accountNav(path)+'<section id="ap-account-panel"></section>';document.getElementById('logout').onclick=logout;window.AltaWorkspace.renderAccountPanel(path,document.getElementById('ap-account-panel'),auth,user);}\n`+js.slice(end);
fs.writeFileSync('account.js',js);
console.log('Built unified PURE storefront, product routes, research workspace, and account integration. Catalog unchanged: '+products.length+' records / '+variants+' variants.');
