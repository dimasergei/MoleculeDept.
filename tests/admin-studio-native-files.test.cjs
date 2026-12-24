'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../ios/PureStudio/StudioWebSession.swift'), 'utf8');
const script = source.match(/let script = """\n([\s\S]*?)\n        """/)[1].split('\n').map(line => line.replace(/^        /, '')).join('\n');

function harness(t, { url = 'https://www.moleculedept.com/admin-studio.html', native = true, reply = () => Promise.resolve([]) } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const requests = [];
  dom.window.webkit = { messageHandlers: { pureApp: { postMessage() {} } } };
  if (native) dom.window.webkit.messageHandlers.pureFiles = { postMessage(value) { requests.push(JSON.parse(JSON.stringify(value))); return reply(value); } };
  dom.window.eval(script);
  return { bridge: dom.window.PureNativeFiles, requests };
}

test('native file capability is absent on other origins, other pages and older app builds', t => {
  assert.equal(harness(t, { url: 'https://outside.example/admin-studio.html' }).bridge, undefined);
  assert.equal(harness(t, { url: 'https://www.moleculedept.com/admin-orders.html' }).bridge, undefined);
  assert.equal(harness(t, { native: false }).bridge, undefined);
});

test('native pick returns the actual selected files and preserves cancellation', async t => {
  const selected = [{ name: 'Photo.jpg', mime: 'image/jpeg', size: 3, base64: 'YWJj' }];
  const h = harness(t, { reply: body => Promise.resolve(body.kind === 'photos' ? selected : []) });
  assert.equal(h.bridge.version, 1);
  assert.ok(Object.isFrozen(h.bridge));
  assert.deepEqual(await h.bridge.pick('photos'), selected);
  assert.deepEqual(await h.bridge.pick('camera'), []);
  assert.deepEqual(h.requests, [{ type: 'pick', kind: 'photos' }, { type: 'pick', kind: 'camera' }]);
});

test('native save transfers file bytes without accepting a remote URL or credential', async t => {
  const h = harness(t, { reply: () => Promise.resolve({ presented: true }) });
  const result = await h.bridge.save({ name: 'report.csv', mime: 'text/csv', base64: 'YWJj', url: 'https://outside.example/private', token: 'never-forward' });
  assert.deepEqual(result, { presented: true });
  assert.deepEqual(h.requests, [{ type: 'save', name: 'report.csv', mime: 'text/csv', base64: 'YWJj' }]);
  assert.equal(JSON.stringify(h.requests).includes('never-forward'), false);
});

test('native errors remain rejected promises instead of reporting a saved file', async t => {
  const h = harness(t, { reply: () => Promise.reject(new Error('File picker unavailable')) });
  await assert.rejects(h.bridge.pick('files'), /File picker unavailable/);
  await assert.rejects(h.bridge.save({ name: 'report.csv', mime: 'text/csv', base64: 'YWJj' }), /File picker unavailable/);
});
