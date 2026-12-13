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


test('execution catalog blocks denied Venice inference while visibility catalog remains available', async () => {
  let limitsCalls = 0, modelCalls = 0;
  const deps = {
    env: { VENICE_API_KEY: 'synthetic-venice-key' },
    fetchImpl: async url => {
      const pathname = new URL(url).pathname;
      if (pathname === '/api/v1/models') { modelCalls++; return json({ data: [raw('deepseek-v4-1-flash-1017-uncensored')] }); }
      if (pathname === '/api/v1/api_keys/rate_limits') { limitsCalls++; return json({ data: {
        accessPermitted: false, apiTier: { id: 'free', isCharged: false },
        balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }
      } }); }
      throw new Error('Unexpected provider path: ' + pathname);
    }
  };
  await assert.rejects(provider.catalog({ ...deps, catalogProvider: 'venice', requireRunnable: true }), error =>
    error.code === 'PROVIDER_ACCESS' && /API credits or inference access/i.test(error.message));
  const visible = await provider.catalog({ ...deps, catalogProvider: 'venice' });
  assert.deepEqual(visible.map(row => row.id), ['deepseek-v4-1-flash-1017-uncensored']);
  assert.equal(limitsCalls, 1, 'visibility-only catalogue never probes or weakens inference access');
  assert.equal(modelCalls, 2);
});

test('Studio picker disables every unavailable provider model and execution requires runnable providers', () => {
  const fs = require('node:fs'), path = require('node:path'), root = path.join(__dirname, '..');
  const client = fs.readFileSync(path.join(root, 'admin-studio.js'), 'utf8');
  const agent = fs.readFileSync(path.join(root, 'lib/studio-agent.js'), 'utf8');
  assert.ok(client.includes("const runnable = connected && providerReady(providerId);"));
  assert.ok(client.includes("option.disabled = busy || !runnable;"));
  assert.ok(client.includes("API credits required"));
  assert.ok(client.includes("if (locked() || !runnable) return;"));
  assert.ok(agent.includes("catalogProvider: catalogScope, requireRunnable: true"));
});


test('dual-provider picker keeps unavailable Venice visible while routing returns only connected models', async () => {
  const deps = {
    env: { VENICE_API_KEY: 'synthetic-venice-key', OPENAI_API_KEY: 'synthetic-openai-key' },
    fetchImpl: async url => {
      const target = new URL(url);
      if (target.hostname === 'api.venice.ai' && target.pathname === '/api/v1/models') {
        return json({ data: [raw('deepseek-v4-1-flash-uncensored')] });
      }
      if (target.hostname === 'api.venice.ai' && target.pathname === '/api/v1/api_keys/rate_limits') {
        return json({ data: {
          accessPermitted: false, apiTier: { id: 'free', isCharged: false },
          balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }
        } });
      }
      if (target.hostname === 'api.openai.com' && target.pathname === '/v1/models') {
        return json({ data: [{ id: 'gpt-6.2-astra' }] });
      }
      throw new Error('Unexpected provider URL: ' + url);
    }
  };
  const visible = await provider.discoverProviders(deps);
  assert.deepEqual(visible.models.map(row => row.id).sort(), [
    'deepseek-v4-1-flash-uncensored', 'openai/gpt-6.2-astra'
  ]);
  assert.equal(visible.providers.find(row => row.id === 'venice').connected, false);
  assert.equal(visible.providers.find(row => row.id === 'openai').connected, true);

  const runnable = await provider.catalog(deps);
  assert.deepEqual(runnable.map(row => row.id), ['openai/gpt-6.2-astra']);

  const veniceVisible = await provider.catalog({ ...deps, catalogProvider: 'venice' });
  assert.deepEqual(veniceVisible.map(row => row.id), ['deepseek-v4-1-flash-uncensored']);
});
