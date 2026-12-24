'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { normalizeInquiry } = require('../lib/site-inquiry');
const source = fs.readFileSync(path.join(__dirname, '../local-inquiry.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const html = `<a href="#local-request" data-local-service="delivery">Arrange delivery</a>
<a href="#local-request" data-local-service="pickup">Arrange pickup</a>
<form id="local-request" method="post" action="/local" data-local-inquiry>
<label>Name<input name="name" required maxlength="120"></label>
<label>Email<input name="email" type="email" required maxlength="254"></label>
<label>Organization<input name="organization" maxlength="180"></label>
<label>Service<select name="service"><option value="question">Question</option><option value="pickup">Pickup</option><option value="delivery">Delivery</option></select></label>
<label>Postal code<input name="postal_code" maxlength="7"></label><small data-local-postal-hint></small>
<label>Message<textarea name="message" required maxlength="3600"></textarea></label>
<label><input name="consent" type="checkbox" required>Use my details to respond</label>
<input name="website" tabindex="-1" autocomplete="off">
<button type="submit" disabled><span data-local-submit-label>Send request</span><svg aria-hidden="true"></svg></button>
<p data-local-inquiry-status></p></form>`;

test('a rebuild removes stale local inquiry assets and never reinstates the form', t => {
  const {buildLocalPresence} = require('../scripts/local-presence-build.cjs');
  const {site} = require('../config/site.ts');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-shipping-only-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  fs.writeFileSync(path.join(out, 'shipping-policy.html'), '<main><h1>Shipping</h1></main>');
  const obsolete = ['local-inquiry.js', 'local-engagement.js'];
  for (const asset of obsolete) fs.writeFileSync(path.join(out, asset), 'old script');
  fs.writeFileSync(path.join(out, 'local.html'), html);
  for (let i = 0; i < 2; i++) {
    buildLocalPresence(out, site);
    for (const asset of obsolete) assert.equal(fs.existsSync(path.join(out, asset)), false);
    const published = fs.readFileSync(path.join(out, 'local.html'), 'utf8');
    assert.doesNotMatch(published, /local-inquiry|local-engagement\.js|data-local-service|#local-request|pick[ -]?up|local delivery/i);
    assert.match(published, /href="\/contact"/);
  }
});

// The old client is no longer distributed. Keep its privacy and retry checks
// isolated from the published shipping page for visitors with cached HTML.
async function fixture(t, fetchImpl) {
  const dom = new JSDOM(html, { url: 'https://moleculedept.com/local', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  const calls = [];
  w.matchMedia = () => ({ matches: true });
  w.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    return fetchImpl ? fetchImpl(body, calls.length) : { ok: true, status: 202, json: async () => ({ received: true, saved: true, reference: 'REQ-' + body.request_id.toUpperCase() }) };
  };
  w.eval(source);
  await tick();
  const form = w.document.querySelector('form');
  const fields = form.elements;
  fields.namedItem('name').value = 'Local customer';
  fields.namedItem('email').value = 'customer@example.test';
  fields.namedItem('message').value = 'Please confirm a pickup time for my existing order.';
  fields.namedItem('consent').checked = true;
  const fire = (node, type) => node.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
  return { w, form, fields, calls, fire, submit: () => fire(form, 'submit'), output: form.querySelector('[data-local-inquiry-status]') };
}

test('local service controls select, focus and scroll without overriding reduced motion', async t => {
  const { w, form, fields } = await fixture(t);
  assert.equal(form.querySelector('button[type="submit"]').disabled, false);
  let scroll;
  form.scrollIntoView = options => { scroll = options; };
  w.document.querySelector('[data-local-service="delivery"]').click();
  assert.equal(fields.namedItem('service').value, 'delivery');
  assert.equal(fields.namedItem('postal_code').required, true);
  assert.equal(w.document.activeElement, fields.namedItem('service'));
  assert.equal(scroll.behavior, 'instant');
  w.document.querySelector('[data-local-service="pickup"]').click();
  assert.equal(fields.namedItem('postal_code').required, false);
});

test('delivery requires a valid Canadian postal code and sends a normalized saved inquiry only', async t => {
  const { w, form, fields, calls, submit, output } = await fixture(t);
  const completed = [];
  w.addEventListener('pure:local-inquiry-success', event => completed.push(JSON.parse(JSON.stringify(event.detail))));
  fields.namedItem('service').value = 'delivery';
  submit(); await tick(); assert.equal(calls.length, 0);
  fields.namedItem('postal_code').value = 'D2L 3G1';
  submit(); await tick(); assert.equal(calls.length, 0);
  fields.namedItem('postal_code').value = 'n2l3g1';
  submit(); await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/customer-config');
  assert.equal(calls[0].init.credentials, 'same-origin');
  const payload = normalizeInquiry(calls[0].body);
  assert.equal(payload.type, 'contact');
  assert.equal(payload.topic, 'Local delivery');
  assert.equal(payload.country, 'Canada');
  assert.match(payload.message, /Postal code: N2L 3G1/);
  assert.equal(payload.address, undefined);
  assert.match(output.textContent, /Request received.*No order has been placed/);
  assert.equal(output.dataset.state, 'success');
  assert.equal(form.getAttribute('aria-busy'), null);
  assert.equal(form.querySelector('[data-local-submit-label]').textContent, 'Send request');
  assert.ok(form.querySelector('button svg'));
  assert.deepEqual(completed, [{service:'delivery'}], 'success exposes only the service choice, with no customer or request fields');
});

test('pending submissions cannot duplicate and a failed response keeps fields and request identity for retry', async t => {
  let release;
  const { form, fields, calls, submit, output } = await fixture(t, (body, count) => count === 1
    ? new Promise(resolve => { release = () => resolve({ ok: false, status: 503, json: async () => ({ error: 'Please retry.' }) }); })
    : { ok: true, status: 202, json: async () => ({ received: true, saved: true, reference: 'REQ-' + body.request_id.toUpperCase() }) });
  submit(); submit();
  assert.equal(calls.length, 1);
  assert.equal(form.querySelector('button').disabled, true);
  assert.equal(form.getAttribute('aria-busy'), 'true');
  release(); await tick();
  assert.equal(output.dataset.state, 'error');
  assert.match(output.textContent, /Please retry.*REQ-/);
  assert.equal(fields.namedItem('name').value, 'Local customer');
  submit(); await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.request_id, calls[1].body.request_id);
  assert.deepEqual(calls[0].body, calls[1].body);
  assert.equal(output.dataset.state, 'success');
});

test('unconfirmed success and malformed server responses never clear customer details or show success', async t => {
  for (const result of [
    { ok: true, status: 200, json: async () => ({ received: true, saved: false, reference: 'REQ-WRONG' }) },
    { ok: true, status: 200, json: async () => { throw Error('HTML response'); } },
    { ok: false, status: 409, json: async () => ({ error: 'Conflict' }) }
  ]) {
    const { w, fields, submit, output } = await fixture(t, () => result);
    const completed = [];
    w.addEventListener('pure:local-inquiry-success', event => completed.push(event.detail));
    submit(); await tick();
    assert.equal(output.dataset.state, 'error');
    assert.equal(fields.namedItem('name').value, 'Local customer');
    assert.match(output.textContent, /Reference: REQ-/);
    assert.equal(completed.length, 0, 'unconfirmed responses never count as leads');
  }
});

test('a confirmed success rotates the identity for a genuinely new request and uses text-only feedback', async t => {
  const { fields, calls, submit, output, w } = await fixture(t, (body, count) => count === 1
    ? { ok: true, status: 202, json: async () => ({ received: true, saved: true, reference: 'REQ-' + body.request_id.toUpperCase() }) }
    : { ok: false, status: 400, json: async () => ({ error: '<img src=x onerror=alert(1)>' }) });
  submit(); await tick();
  for (const [name, value] of Object.entries({ name: 'Local customer', email: 'customer@example.test', message: 'Another separate inquiry about pickup.' })) fields.namedItem(name).value = value;
  fields.namedItem('consent').checked = true;
  submit(); await tick();
  assert.notEqual(calls[0].body.request_id, calls[1].body.request_id);
  assert.match(output.textContent, /<img/);
  assert.equal(output.querySelector('img'), null);
  w.eval(source); await tick();
  submit(); await tick();
  assert.equal(calls.length, 3, 'script initialization must not attach duplicate handlers');
});

test('inquiries require consent, a real message, and a valid email before requesting anything', async t => {
  const { fields, submit, calls } = await fixture(t);
  fields.namedItem('consent').checked = false; submit(); await tick();
  fields.namedItem('consent').checked = true; fields.namedItem('message').value = 'short'; submit(); await tick();
  fields.namedItem('message').value = 'A valid local inquiry to the team.'; fields.namedItem('email').value = 'invalid'; submit(); await tick();
  assert.equal(calls.length, 0);
});
