'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {configuredOrigin, isAllowedOrigin} = require('../lib/checkout-security');
const current = 'https://www.moleculedept.com';
const legacy = 'https://altapurelabs.com';

test('either production configuration accepts only the canonical storefront origin', () => {
  for (const configured of [current, legacy, 'https://getpurelabs.com', 'https://moleculedept.com']) {
    assert.equal(configuredOrigin(configured), current);
    assert.equal(isAllowedOrigin(current, configured), true);
    for (const origin of [undefined, null, 'null', 'http://getpurelabs.com',
      legacy, current+'/', current+':444', current+'.evil.test', 'https://evil.test',
      'https://preview.vercel.app', 'https://getpurelabs.com', 'https://moleculedept.com']) {
      assert.equal(isAllowedOrigin(origin, configured), false, String(origin));
    }
  }
});

test('preview and other configured origins stay isolated from production aliases', () => {
  const preview = 'https://pure-preview.vercel.app';
  assert.equal(isAllowedOrigin(preview, preview), true);
  for (const origin of [current, legacy, 'https://other.vercel.app']) {
    assert.equal(isAllowedOrigin(origin, preview), false);
  }
});

test('invalid site configuration still fails closed', () => {
  for (const configured of [undefined, '', 'http://getpurelabs.com',
    'https://user:password@getpurelabs.com', current+'/account', current+'?next=x', current+'#x']) {
    assert.throws(() => configuredOrigin(configured), /HTTPS origin/);
    assert.throws(() => isAllowedOrigin(current, configured), /HTTPS origin/);
  }
});
