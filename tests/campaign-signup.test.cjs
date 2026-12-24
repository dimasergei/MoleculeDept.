'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { handle } = require('../lib/campaign-signup');

const site = 'https://www.moleculedept.com';
const email = 'researcher@example.test';
const env = {
  SITE_URL: site,
  ORDER_CONFIRMATION_FROM: 'PURE <support@moleculedept.com>',
  RESEND_API_KEY: 'fake-key',
  CHECKOUT_RATE_LIMIT_SECRET: 'test-secret-only-for-the-campaign-mailer'
};

function fixture(options = {}) {
  const inserts = [];
  const sends = [];
  const dependencies = {
    env: { ...env, ...options.env },
    rateLimit: async () => {},
    db: {
      from(table) {
        assert.equal(table, 'commerce_campaign_signups');
        return {
          async insert(row) {
            inserts.push(row);
            return { error: options.storageError };
          }
        };
      }
    },
    async fetchImpl(url, request) {
      sends.push({ url, request });
      return Response.json({ id: 'fake-mail-id' });
    }
  };
  async function signup(input = email, consent = true, source = 'pure-club') {
    const res = {
      status(code) { this.code = code; return this; },
      json(data) { return { status: this.code, data }; }
    };
    return handle({
      headers: { origin: site, 'content-type': 'application/json' },
      body: { email: input, consent, source }
    }, res, dependencies);
  }
  return { signup, inserts, sends };
}

test('an opted-in subscriber is enrolled without issuing or emailing a coupon', async () => {
  for (const source of ['pure-club', null]) {
    const { signup, inserts, sends } = fixture();
    assert.deepEqual(await signup(' RESEARCHER@example.test ', true, source), {
      status: 200, data: { subscribed: true }
    });
    assert.deepEqual(inserts, [{ email }]);
    assert.deepEqual(sends, []);
  }
});

test('an existing subscription can be confirmed without sending mail', async () => {
  const { signup, sends } = fixture({ storageError: { code: '23505' } });
  assert.deepEqual(await signup(), { status: 200, data: { subscribed: true } });
  assert.deepEqual(sends, []);
});

test('consent and a successful signup write are required before sending', async () => {
  const withoutConsent = fixture();
  assert.equal((await withoutConsent.signup(email, false)).status, 400);
  assert.deepEqual(withoutConsent.inserts, []);
  assert.deepEqual(withoutConsent.sends, []);
  const storageFailure = fixture({ storageError: { code: 'P0001' } });
  assert.equal((await storageFailure.signup()).status, 503);
  assert.deepEqual(storageFailure.sends, []);
});
