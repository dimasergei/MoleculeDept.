'use strict';
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const studio = require('../../lib/admin-studio');
const auth = require('../../lib/admin-auth');
const venice = require('./studio-venice-fixture.cjs');

// Exercise the authenticated public catalog, including both provider adapters
// and the final browser-facing record serializer. Only mocked GETs are allowed.
async function modelCatalog({ veniceModels = [], openaiModels = null } = {}) {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
    ADMIN_AUTH_SIGNING_SECRET: 'synthetic-catalog-signing-secret-'.repeat(3),
    VENICE_API_KEY: 'synthetic-catalog-venice-key',
    ...(openaiModels ? { OPENAI_API_KEY: 'synthetic-catalog-openai-key' } : {}) };
  const token = 'c'.repeat(43), signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
  const sessionHash = createHmac('sha256', signing).update('session-v2\n' + token).digest('hex');
  const network = [], rpcs = [];
  const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  const deps = { env, now: () => now,
    db: { async rpc(name, args) {
      rpcs.push(name); assert.equal(name, 'pure_admin_resolve_workspace_session'); assert.equal(args.p_session_hash, sessionHash);
      return { data: [{ role: 'ADMIN', username: 'catalog_owner', owner_hash: auth.ownerHash(env), expires_at: new Date(now + 60000).toISOString() }] };
    } },
    fetchImpl: async (url, init) => {
      network.push(url); assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error');
      if (url === 'https://api.venice.ai/api/v1/models?type=text') return json({ data: veniceModels });
      if (url === 'https://api.venice.ai/api/v1/api_keys/rate_limits') return json(venice.limits());
      if (url === 'https://api.openai.com/v1/models' && openaiModels) return json({ data: openaiModels.map(id => ({ id })) });
      assert.fail('Unexpected catalog request: ' + url);
    }
  };
  const req = { method: 'GET', url: '/api/customer-config?studio=models',
    headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin' } };
  const res = { statusCode: 200, headers: {}, status(value) { this.statusCode = value; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    json(value) { this.body = JSON.parse(JSON.stringify(value)); return this; } };
  await studio.handle(req, res, new URL(req.url, env.SITE_URL).searchParams, deps);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return { body: res.body, network, rpcs };
}

module.exports = { modelCatalog };
