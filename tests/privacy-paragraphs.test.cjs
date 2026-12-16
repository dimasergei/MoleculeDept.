'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { splitPrivacyParagraphs } = require('../scripts/publish-search.cjs');

test('privacy formatting preserves text, inline markup, consent controls and other pages', t => {
  const dom = new JSDOM(`<main>
    <div class="pure-policy-content">
      <p>First sentence. Referring page paths, search terms, and fragments. This stream uses analytics cookies for the current browser session. See <a href="https://policies.google.com/privacy">Google’s Privacy Policy</a>.</p>
      <p role="status">Unchanged. We retain payout amounts, confirmed destination details.</p>
      <label><input type="checkbox" data-ga4-cookie-preference> Allow Google Analytics cookies</label>
    </div>
    <p>Unrelated. For partner reporting, we count new referral cookies.</p>
  </main>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const snapshot = () => [doc.body.textContent, ...[...doc.querySelectorAll('a,label,[role="status"],main > p')].map(el => el.outerHTML)];
  const before = snapshot();
  const link = doc.querySelector('a');
  splitPrivacyParagraphs(doc);
  assert.deepEqual(snapshot(), before);
  const parts = doc.querySelectorAll('.pure-policy-content p:not([role])');
  assert.equal(parts.length, 3);
  assert.equal(parts[2].querySelector('a'), link);
  const result = dom.serialize();
  splitPrivacyParagraphs(doc);
  assert.equal(dom.serialize(), result);
});
