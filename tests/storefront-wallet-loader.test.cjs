'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {pathToFileURL} = require('node:url');
const {JSDOM} = require('jsdom');
const esbuild = require('esbuild');

test('published guest checkout loads Stripe.js after a valid wallet estimate', async t => {
  const root = path.resolve(__dirname, '..');
  const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-wallet-'));
  t.after(() => fs.rmSync(outdir, {recursive:true, force:true}));

  // Preserve the production ESM split and real CommonJS Stripe loader. Mocking
  // loadStripe or bundling as CommonJS would mask missing named exports.
  await esbuild.build({
    absWorkingDir:root, entryPoints:['scripts/home/bag.jsx'], outdir,
    bundle:true, splitting:true, format:'esm', outExtension:{'.js':'.mjs'},
    tsconfig:'nextzy-app/tsconfig.json', jsx:'automatic', platform:'browser',
    target:'es2020', minify:true, define:{'process.env.NODE_ENV':'"production"'},
    alias:{'next/image':path.join(root, 'scripts/home/photo.jsx')},
    banner:{js:`const globalThis = window, {document, HTMLElement, HTMLInputElement, Node,
      NodeFilter, MutationObserver, CustomEvent, StorageEvent, getComputedStyle, fetch} = window;`}
  });

  // jsdom does not fetch external scripts. Only the two read-only requests
  // below receive fixtures, and the iframe/payment flow never starts.
  const {window} = new JSDOM('<button>Bag</button>', {url:'https://shop.example/'});
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = window;
  t.after(() => {
    window.close();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  const method = {id:'card', native_provider:'pure_gateway', payment_kind:'card',
    countries:['US'], currency:'USD', gateway_origin:'https://pay.example'};
  window.localStorage.setItem('pp-cart', JSON.stringify([{id:'insulated-travel-pouch', size:'Black · 9-Slot', qty:1}]));
  const scripts = () => window.document.querySelectorAll('script[src^="https://js.stripe.com/"]');
  let estimated = false;
  window.fetch = async (url, options) => {
    if (url.includes('checkout=public')) return Response.json({
      config:{version:'v1', shipping_countries:method.countries}, methods:[method], guest_methods:[method.id]
    });
    assert.equal(JSON.parse(options.body).action, 'wallet-estimate');
    assert.equal(scripts().length, 0);
    estimated = true;
    return Response.json({method_id:method.id, currency:method.currency, delivery:{shipping:'economy',extras:[]},
      total_cents:2995, subtotal_cents:2495, shipping_cents:500, tax_cents:0, discount_cents:0,
      requested_coupon:'', publishableKey:'pk_test_local_fixture_only'});
  };
  const bag = await import(pathToFileURL(path.join(outdir, 'bag.mjs')));
  assert.equal(scripts().length, 0);
  bag.open(window.document.querySelector('button'));
  const deadline = Date.now() + 5000;
  while (!scripts().length && Date.now() < deadline) await delay(25);
  assert.ok(estimated, 'Expected a wallet estimate');
  assert.equal(scripts().length, 1, 'Expected the real Stripe loader to insert its script');
});
