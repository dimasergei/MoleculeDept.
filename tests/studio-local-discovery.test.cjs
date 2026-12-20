'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../admin-studio-local.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, {installed, probe, sessionStorage, phone = false, ...features}) {
  const window = Object.assign(new EventTarget(), {
    PureStudioOllama: { installed }, PureStudioMacStatus: { probe }, ...features
  });
  const document = Object.assign(new EventTarget(), {documentElement:{dataset:{}}});
  const navigator = {userAgent: phone ? 'iPhone' : 'Mac', platform: phone ? 'iPhone' : 'MacIntel'};
  vm.runInNewContext(source, {window, document, navigator, sessionStorage, AbortController,
    setTimeout, clearTimeout, TextEncoder, TextDecoder});
  t.after(() => window.PureStudioLocal.stop());
  return window.PureStudioLocal;
}

test('picker receives verified inventory while optional startup diagnostics are pending', async t => {
  let finish, calls = 0, checks = 0;
  const rows = [{id:'example:9b'}];
  const studio = fixture(t, {
    installed: async () => { calls++; return rows; },
    probe: () => { checks++; return new Promise(resolve => { finish = resolve; }); }
  });
  let pick, ready = false;
  const setup = studio.start().then(() => { ready = true; });
  const list = studio.installed().then(value => { pick = value; });
  await tick();
  assert.equal(pick, rows);
  assert.equal(ready, false);
  assert.equal(calls, 1);
  assert.equal(checks, 1);
  finish({status:'ready', freeBytes:30000000000});
  await Promise.all([setup, list]);
  assert.equal(ready, true);
});

test('a ready startup agent never substitutes for verified local-only inventory', async t => {
  const studio = fixture(t, {
    installed: async () => { throw Error('Ollama cloud disabled check failed'); },
    probe: async () => ({status:'ready'})
  });
  await assert.rejects(studio.installed(), /Check Local models/);
});

test('signing out discards late inventory even if the service ignores cancellation', async t => {
  let finish;
  const studio = fixture(t, {
    installed: () => new Promise(resolve => { finish = resolve; }),
    probe: async () => ({status:'ready'})
  });
  const result = studio.installed();
  studio.stop();
  finish([{id:'example:9b'}]);
  await assert.rejects(result, /Check Local models/);
});

test('iPhone recovers its current owner session when IndexedDB has no pairing record', async t => {
  const code = 'a'.repeat(32);
  let joined;
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => ({get: () => ({result: undefined})}) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  const studio = fixture(t, {
    phone: true,
    indexedDB: {open() {
      const req = {result:db};
      queueMicrotask(() => req.onsuccess());
      return req;
    }},
    sessionStorage: {getItem: key => key === 'pure.mac.session.v2:owner:phone' ? code : null},
    PureStudioMacLink: {join(options) {
      joined = options.code;
      return {installed: async () => [], close() {}};
    }}
  });
  assert.equal(await studio.reconnectPhone('different-owner', () => {}, []), undefined);
  assert.equal(joined, undefined);
  const link = await studio.reconnectPhone('owner', () => {}, []);
  assert.equal(joined, code);
  link.close();
});
