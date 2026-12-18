'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {restoreHomeAnalytics} = require('../scripts/home/analytics.cjs');

test('restores exactly one deferred marketing loader after the homepage export replaces tagged HTML', () => {
  for (const original of ['', '<script src="/marketing-analytics.js?v=old"></script><script defer src="/marketing-analytics.js"></script>']) {
    const dom = new JSDOM('<!doctype html><html><head><title>Pure</title><script type="module" src="/assets/home/start.js"></script>'+original+'</head><body><main>Catalog</main></body></html>');
    try {
      const doc = dom.window.document;
      restoreHomeAnalytics(doc);
      assert.equal(doc.querySelectorAll('script[src^="/marketing-analytics.js"]').length,1);
      assert.ok(doc.head.querySelector('script[src="/marketing-analytics.js"][defer]'));
      assert.equal(doc.title,'Pure');
      assert.equal(doc.querySelector('main').textContent,'Catalog');
      assert.ok(doc.head.querySelector('script[type="module"][src="/assets/home/start.js"]'));
      const first = dom.serialize();
      restoreHomeAnalytics(doc);
      assert.equal(dom.serialize(),first);
    } finally { dom.window.close(); }
  }
});

test('final homepage keeps existing opt-in and private-route boundaries', () => {
  const loader = fs.readFileSync(path.join(__dirname,'../marketing-analytics.js'),'utf8')
    .replace('/* PUBLIC_PATHS */ []',JSON.stringify(['/','/cart','/checkout','/product/glow','/ca/product/glow']))
    .replace('/* GA4_MEASUREMENT_ID */ null',JSON.stringify('G-TEST123'));
  for (const [route,consent,privacy,expected] of [
    ['/',false,false,false],
    ['/',true,false,true],
    ['/',true,true,false],
    ['/cart',true,false,false],
    ['/checkout',true,false,false],
    ['/product/glow',true,false,false],
    ['/ca/product/glow',true,false,false]
  ]) {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>',{
      url:'https://getpurelabs.com'+route, runScripts:'outside-only'
    });
    try {
      const {window} = dom;
      restoreHomeAnalytics(window.document);
      if (consent) window.localStorage.setItem('pure-ga4-analytics-cookies-v2','yes');
      if (privacy) Object.defineProperty(window.navigator,'globalPrivacyControl',{value:true});
      // Evaluate the unchanged loader locally, with no external JS requests.
      window.eval(loader);
      window.eval(loader);
      const scripts = window.document.querySelectorAll('script[src^="https://www.googletagmanager.com/gtag/js"]');
      assert.equal(scripts.length,expected?1:0,route);
      if (expected) {
        assert.equal(window.pureGA4Layer.filter(entry=>entry[0]==='config').length,1);
      } else {
        assert.equal(window.pureGA4Layer,undefined);
      }
      if (route!=='/') assert.equal(window.document.querySelectorAll('script[src="/_vercel/insights/script.js"]').length,0);
    } finally { dom.window.close(); }
  }
});
