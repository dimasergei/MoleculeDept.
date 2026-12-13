'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ownerHash } = require('../lib/admin-auth');
const { createStudioStore } = require('../lib/studio-store');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const keys = require('../lib/studio-free-keys');

const env = {
  ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-signing'.repeat(3),
  STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64url')
};
const owner = ownerHash(env);
const actor = { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: owner, impersonating: false };
const body = { provider_id: 'unlid', api_key: 'synthetic-private-token', unfunded: true };
const remove = { provider_id: body.provider_id };

test('Free keys persist only as owner- and provider-bound ciphertext outside connector lists', async t => {
  const { db, store, other, pg } = await fixture({ actorOwnerHash: owner });
  t.after(() => pg.close());
  const deps = { db, actor, env };
  assert.equal(await keys.get('unlid', deps), null);
  assert.deepEqual(await keys.save(body, deps), { ok: true, provider_id: 'unlid', key_saved: true });
  const [row] = await store.recordList({ namespace: 'job', prefix: 'free-provider:' });
  assert.match(row.key, /^free-provider:[a-f0-9]{64}$/);
  assert.equal(row.expires_at, null);
  assert.equal(row.value.status, undefined);
  assert.match(row.value.secret, /^v1\./);
  assert.ok(!JSON.stringify(row).includes(body.api_key));
  assert.deepEqual(await store.recordList({ namespace: 'connection' }), []);
  assert.equal(await createStudioStore({ db, ownerHash: other }).recordGet(row), null);
  assert.equal(await keys.get('unlid', { db, env }), body.api_key);
  assert.equal(await keys.get('unlid', { ...deps, actor: { ...actor, method: 'worker' } }), body.api_key);
  assert.equal(await keys.get('kitani', deps), null);

  // A copied ciphertext cannot authenticate under a different route or owner.
  const copied = { recordGet: async () => row };
  await assert.rejects(keys.get('kitani', { ...deps, store: copied }), { code: 'CONNECTION_KEY_CHANGED' });
  await assert.rejects(keys.get('unlid', { store: copied, env: { ...env, ADMIN_AUTH_EMAIL: 'other@example.test' } }),
    { code: 'CONNECTION_KEY_CHANGED' });
  await keys.save({ ...body, api_key: 'new-synthetic-token' }, deps);
  assert.equal(await keys.get('unlid', deps), 'new-synthetic-token');
  assert.equal((await store.recordGet(row)).version, row.version + 1);
  assert.deepEqual(await keys.remove(remove, deps), { ok: true, provider_id: 'unlid', key_saved: false });
  await keys.remove(remove, deps);
  assert.equal(await keys.get('unlid', deps), null);
});

test('Free key writes require the owner session, a registered provider, and a strict unfunded acknowledgement', async () => {
  const deps = { env, actor, store: { recordGet: () => assert.fail('No record should be accessed') } };
  for (const override of [undefined, { method: 'worker' }, { role: 'TEAM' }, { actor_role: 'TEAM' },
    { impersonating: true }, { owner_hash: 'a'.repeat(64) }]) {
    const bad = { ...deps, actor: override && { ...actor, ...override } };
    await assert.rejects(keys.save(body, bad), { code: 'ACCESS_DENIED' });
    await assert.rejects(keys.remove(remove, bad), { code: 'ACCESS_DENIED' });
  }
  for (const provider_id of ['__proto__', 'OPENAI', 'venice', 'unlid/../kitani', null, ['unlid']]) {
    await assert.rejects(keys.save({ ...body, provider_id }, deps), { code: 'INVALID_PROVIDER' });
    await assert.rejects(keys.get(provider_id, deps), { code: 'INVALID_PROVIDER' });
  }
  for (const unfunded of [false, 'true', 1, undefined]) {
    await assert.rejects(keys.save({ ...body, unfunded }, deps), { code: 'UNFUNDED_KEY_REQUIRED' });
  }
  await assert.rejects(keys.save({ ...body, endpoint: 'https://example.test' }, deps), { code: 'INVALID_REQUEST' });
  for (const api_key of ['', null, 'Bearer ' + body.api_key, body.api_key + '\n', 'a'.repeat(4097)]) {
    await assert.rejects(keys.save({ ...body, api_key }, deps), err =>
      err.code === 'INVALID_TOKEN' && !err.message.includes(body.api_key));
  }
  await assert.rejects(keys.save(body, { ...deps, env: { ...env, STUDIO_ENCRYPTION_KEY: '' } }), { code: 'CONNECTIONS_NOT_CONFIGURED' });
});

test('Only dedicated unfunded environment keys can override saved Free keys', async () => {
  for (const id of ['inferway', 'kitani', 'malibu', 'unlid', 'crowllm', 'abusegpt', 'kyrune', 'electronhub', 'groq']) {
    const name = id.toUpperCase() + '_API_KEY';
    const generic = { [name]: 'synthetic-general-purpose' };
    assert.equal(await keys.get(id, { env: generic }), null);
    const dedicated = { ...generic, ['STUDIO_FREE_' + name]: body.api_key };
    assert.equal(await keys.get(id, { env: dedicated }), body.api_key);
    const deps = { env: { ...env, ...dedicated }, actor };
    await assert.rejects(keys.save({ ...body, provider_id: id }, deps), { code: 'SERVER_MANAGED_KEY' });
    await assert.rejects(keys.remove({ provider_id: id }, deps), { code: 'SERVER_MANAGED_KEY' });
    await assert.rejects(keys.get(id, { ...deps, actor: { ...actor, role: 'TEAM' } }), { code: 'ACCESS_DENIED' });
  }
});
