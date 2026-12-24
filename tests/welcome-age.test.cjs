'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const dialog = fs.readFileSync('site-build.cjs', 'utf8').match(/<dialog id="ap-age-dialog"[\s\S]*?<\/dialog>/)[0];
const storefront = fs.readFileSync('storefront-v2.js', 'utf8');

async function fixture(t, {prior, cookie, country='US', pending=false} = {}) {
  const dom = new JSDOM('<main id="ap-main"></main>' + dialog, { url: 'https://www.moleculedept.com/shop', runScripts: 'outside-only' });
  const w = dom.window;
  t.after(() => w.close());
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.fetch = async () => ({ ok: true, json: async () => [] });
  if (cookie) w.document.cookie = cookie + '; Path=/';
  if (prior !== undefined) w.localStorage.setItem('ap-age-verified', JSON.stringify(prior));
  w.AltaLocale = {country, countryReady: pending ? new Promise(() => {}) : Promise.resolve(), onChange() {}, t(_key, fallback) { return fallback; }};
  w.eval(storefront);
  await new Promise(resolve=>setImmediate(resolve));
  return {w, gate: w.document.querySelector('dialog')};
}

test('the US 21+ notice is nonmodal and still requires explicit acceptance', async t => {
  const {w,gate} = await fixture(t, {prior:true});
  const accept = gate.querySelector('[data-action="age-confirm"]');
  assert.equal(gate.open,true);
  assert.equal(gate.querySelector('h2').textContent,'21+ only');
  assert.equal(gate.querySelector('[data-age-loading]').hidden,true);
  assert.equal(gate.querySelector('[data-age-options]').hidden,false);
  assert.equal(accept.disabled,false);
  assert.notEqual(w.document.activeElement,accept);
  assert.equal(gate.hasAttribute('aria-modal'),false);
  gate.querySelector('[data-action="age-dismiss"]').click();
  assert.equal(gate.open,false);
  assert.equal(w.localStorage.getItem('pure-age-notice-v1'),'dismissed');
  assert.equal(w.document.cookie,'');
  w.AltaStore.requireAgeConfirmation();
  assert.equal(gate.open,true);
  gate.querySelector('[data-action="age-exit"]').click();
  assert.equal(gate.open,true);
  assert.match(gate.querySelector('#ap-age-message').textContent,/21\+/);
  assert.equal(w.document.cookie,'');
  accept.click();
  assert.equal(gate.open,false);
  assert.equal(w.document.cookie,'pure_age=21-v1');
  const cookie = w.document.cookie;
  assert.equal((await fixture(t,{cookie})).gate.open,false);
});

test('a current US consent cookie skips the dialog regardless of legacy regional storage', async t => {
  const {gate} = await fixture(t, {prior:'welcome-1:CA:19',cookie:'pure_age=21-v1'});
  assert.equal(gate.open,false);
  assert.equal((await fixture(t,{cookie:'pure_age=19-v1'})).gate.open,true);
  assert.equal((await fixture(t,{cookie:'pure_age=21-v10'})).gate.open,true);
});

test('only a qualifying earlier consent migrates for United States visitors', async t => {
  const saved=await fixture(t,{prior:'welcome-1:US:21'});
  assert.equal(saved.gate.open,false);
  assert.equal(saved.w.document.cookie,'pure_age=21-v1');
  assert.equal(saved.w.localStorage.getItem('ap-age-verified'),null);
  const tooYoung=await fixture(t,{prior:'welcome-1:CA:19'});
  assert.equal(tooYoung.gate.open,true);
  assert.equal(tooYoung.w.document.cookie,'');
});

test('Canada, other countries and unknown locations browse without an age dialog', async t => {
  for(const country of ['CA','GB','AU',null]){
    const {w,gate}=await fixture(t,{country});
    assert.equal(gate.open,false);assert.equal(w.document.cookie,'');
  }
});

test('an unresolved country does not flash a blocking dialog for Canadian visitors', async t => {
 const {gate}=await fixture(t,{country:null,pending:true});assert.equal(gate.open,false);
});
