'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {publishIndexNowKey} = require('../scripts/publish-indexnow-key.cjs');

test('IndexNow verification is optional, production scoped and safe to publish twice', t => {
  const out = mkdtempSync(join(tmpdir(), 'indexnow-test-'));
  t.after(() => rmSync(out, {recursive: true, force: true}));
  const key = 'fixture-only-1234';
  publishIndexNowKey(out, {});
  publishIndexNowKey(out, {INDEXNOW_SITE_KEY:key});
  publishIndexNowKey(out, {INDEXNOW_SITE_KEY: key, VERCEL_ENV: 'preview'});
  assert.deepEqual(readdirSync(out), []);
  for (const invalid of ['short', '../outside-file', 'x'.repeat(129), key + '\n', key + '\r']) {
    assert.throws(() => publishIndexNowKey(out, {INDEXNOW_SITE_KEY: invalid}), /8–128/);
  }
  assert.deepEqual(readdirSync(out), []);
  for (let i = 0; i < 2; i++) {
    publishIndexNowKey(out, {INDEXNOW_SITE_KEY: key, VERCEL_ENV: 'production'});
  }
  assert.deepEqual(readdirSync(out), [key + '.txt']);
  assert.equal(readFileSync(join(out, key + '.txt'), 'utf8'), key);
});

test('production never overwrites an existing resource at the verification path', t => {
 const out=mkdtempSync(join(tmpdir(),'indexnow-test-'));
 t.after(()=>rmSync(out,{recursive:true,force:true}));
 const key='existing-asset';
 writeFileSync(join(out,key+'.txt'),'different public document','utf8');
 assert.throws(()=>publishIndexNowKey(out,{INDEXNOW_SITE_KEY:key,VERCEL_ENV:'production'}),/occupied/);
 assert.equal(readFileSync(join(out,key+'.txt'),'utf8'),'different public document');
});
