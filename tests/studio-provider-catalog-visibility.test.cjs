'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');

const prices = () => ({ input: { usd: 0, diem: 0 }, output: { usd: 0, diem: 0 } });
const raw = id => ({ id, type: 'text', model_spec: {
  name: id, availableContextTokens: 65536, offline: false,
  capabilities: { supportsFunctionCalling: true }, pricing: prices()
} });
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' }
});

test('Venice models stay visible when inference access is denied', async () => {
  const paths = [];
  const result = await provider.discoverProviders({
    env: { VENICE_API_KEY: 'synthetic-venice-key' },
    fetchImpl: async url => {
      const pathname = new URL(url).pathname; paths.push(pathname);
      if (pathname === '/api/v1/models') return json({ data: [raw('deepseek-v4-1-flash-uncensored')] });
      if (pathname === '/api/v1/api_keys/rate_limits') return json({ data: {
        accessPermitted: false, apiTier: { id: 'free', isCharged: false },
        balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }
      } });
      throw new Error('Unexpected provider path: ' + pathname);
    }
  });
  const venice = result.providers.find(row => row.id === 'venice');
  assert.deepEqual(new Set(paths), new Set(['/api/v1/models', '/api/v1/api_keys/rate_limits']));
  assert.equal(venice.connected, false);
  assert.equal(venice.catalog_verified, true);
  assert.equal(venice.inference_verified, true);
  assert.equal(venice.error.code, 'PROVIDER_ACCESS');
  assert.match(venice.error.message, /API credits or inference access/i);
  assert.deepEqual(result.models.map(row => row.id), ['deepseek-v4-1-flash-uncensored']);
});

test('Venice models stay visible when the account health check is temporarily unavailable', async () => {
  const result = await provider.discoverProviders({
    env: { VENICE_API_KEY: 'synthetic-venice-key' },
    fetchImpl: async url => {
      const pathname = new URL(url).pathname;
      if (pathname === '/api/v1/models') return json({ data: [raw('abliteration-abliterated-model-large-flash')] });
      if (pathname === '/api/v1/api_keys/rate_limits') return json({ error: 'private upstream detail' }, 503);
      throw new Error('Unexpected provider path: ' + pathname);
    }
  });
  const venice = result.providers.find(row => row.id === 'venice');
  assert.equal(venice.connected, false);
  assert.equal(venice.catalog_verified, true);
  assert.equal(venice.inference_verified, false);
  assert.equal(venice.error.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(JSON.stringify(venice).includes('private upstream detail'), false);
  assert.deepEqual(result.models.map(row => row.id), ['abliteration-abliterated-model-large-flash']);
});
