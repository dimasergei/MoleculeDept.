'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {header,publicHeader,productHeader,footer,isPrivateShell}=require('../lib/plain-shell.cjs');
const {refreshAccountChrome}=require('../scripts/account-public-chrome.cjs');
const vercel=require('../config/legacy-routes.json');

test('account publishes the shared icon header but does not alter account behavior',()=>{
  const source=`<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body>${header}
    <main id="ap-main-account"><div id="account-root"><form action="/api/account"><input name="email" type="email"></form></div></main>${footer}
    <dialog id="ap-cart-dialog"><p>Native bag</p></dialog><script src="/account-navigation.js"></script><script src="/account-experience.js"></script><script src="/account.js"></script></body></html>`;
  const once=refreshAccountChrome(source);
  assert.equal(refreshAccountChrome(once),once,'repeat publication must not duplicate chrome');
  const before=new JSDOM(source),after=new JSDOM(once);
  try{
    const d=after.window.document,old=before.window.document;
    assert.equal(d.querySelector('body > header').outerHTML,publicHeader?new JSDOM(publicHeader).window.document.querySelector('header').outerHTML:new JSDOM(productHeader).window.document.querySelector('header').outerHTML);
    assert.equal(d.querySelectorAll('[data-plain-bag]').length,1);
    assert.equal(d.querySelector('.pure-dock'),null);
    const styles=d.querySelectorAll('style[data-pure-account-body]');
    assert.equal(styles.length,1);
    assert.match(styles[0].textContent,/body:not\(\.ap-checkout-page\) #ap-main-account/);
    assert.match(styles[0].textContent,/var\(--pure-bg/);
    for(const selector of ['main','#ap-cart-dialog','meta[name="robots"]','script[src="/account-navigation.js"]','script[src="/account-experience.js"]','script[src="/account.js"]']){
      assert.equal(d.querySelector(selector).outerHTML,old.querySelector(selector).outerHTML,selector);
    }
    for(const route of ['/account','/my-account','/my-account/:path*','/bulk-orders/checkout']){
      assert.equal(vercel.rewrites.find(rule=>rule.source===route)?.destination,'/account.html',route);
    }
  }finally{before.window.close();after.window.close();}
});

test('subscription receives the same icon-only header and account styles, retaining its controls',()=>{
  const input='<!doctype html><html><head></head><body><header class="plain-top">PURE</header><main id="monthly-main"><div class="monthly-account-nav" hidden></div><div id="monthly-content"></div></main></body></html>';
  const doc=new JSDOM(refreshAccountChrome(input,{subscription:true})).window.document;
  assert.equal(doc.querySelector('header a.pure-wordmark').textContent.trim(),'');
  assert.ok(doc.querySelector('header a.pure-wordmark svg path'));
  assert.ok(doc.querySelector('main #monthly-content'));
  assert.ok(doc.querySelector('style[data-pure-account-body]').textContent.includes('cv-member-shop'));
});

test('gift cards and the subscription planner use storefront navigation, but checkout stays private',()=>{
  for(const path of ['gift-cards.html','subscribe-and-save.html']) assert.equal(isPrivateShell(path),false,path);
  for(const path of ['checkout.html','cart.html','admin-studio.html']) assert.equal(isPrivateShell(path),true,path);
});
